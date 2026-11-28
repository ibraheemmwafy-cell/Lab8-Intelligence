import sys,zipfile,json,tempfile,pathlib,hashlib,shutil,gc
import onnxruntime as ort
import numpy as np
with zipfile.ZipFile(sys.argv[1]) as z,tempfile.TemporaryDirectory() as d:
    m=json.loads(z.read("manifest.json"))
    assert m["experimentalRepair"] is True
    count=0
    sam_embedding=None
    florence_hidden=None
    decoder_outputs={}
    for f in m["files"]:
        n=f["name"]
        assert pathlib.Path(n).name==n and n not in (".","..")
        p=pathlib.Path(d)/n
        with z.open(n) as a,p.open("wb") as b: shutil.copyfileobj(a,b)
        with p.open("rb") as a: assert hashlib.file_digest(a,"sha256").hexdigest()==f["sha256"]
        assert p.stat().st_size==f["bytes"]
        if n.endswith(".onnx"):
            opts=ort.SessionOptions();opts.intra_op_num_threads=2
            s=ort.InferenceSession(str(p),sess_options=opts,providers=["CPUExecutionProvider"])
            print(n,[(i.name,i.shape,i.type) for i in s.get_inputs()],flush=True)
            if "florence2-vision" in n:
                i=s.get_inputs()[0]
                assert len(s.get_inputs())==1 and len(i.shape)==4 and i.type=="tensor(float)"
                shape=[v if isinstance(v,int) and v>0 else [1,3,768,768][k] for k,v in enumerate(i.shape)]
                out=s.run(None,{i.name:np.zeros(shape,dtype=np.float32)})
                assert out and all(v.size and np.isfinite(v).all() for v in out)
                assert out[0].ndim == 3 and out[0].shape[0] == 1 and out[0].shape[2] == 768, ("Unexpected Florence vision output", [v.shape for v in out])
                print("Florence vision contract passed", [v.shape for v in out], flush=True)
                print("Florence inference passed",flush=True)
            if "siglip2-base" in n:
                i=s.get_inputs()[0]
                assert i.name=="pixel_values" and i.type=="tensor(float)"
                image=np.linspace(-1,1,3*512*512,dtype=np.float32).reshape(1,3,512,512)
                pooled=s.run(["pooler_output"],{i.name:image})[0]
                assert pooled.shape==(1,768) and np.isfinite(pooled).all()
                assert np.linalg.norm(pooled)>0
                print("SigLIP2 semantic inference passed",flush=True)
            if "dinov2-large" in n:
                i=s.get_inputs()[0]
                image=np.linspace(-1,1,3*224*224,dtype=np.float32).reshape(1,3,224,224)
                out=s.run(["last_hidden_state"],{i.name:image})[0]
                assert out.shape==(1,257,1024) and np.isfinite(out).all()
                print("DINOv2 feature inference passed",flush=True)
            if "yolox" in n or "scene-v1" in n or "depth-da3" in n:
                i=s.get_inputs()[0]
                shape=([1,3,640,640] if "yolox" in n else [1,1,3,504,504] if "depth-da3" in n else [1,3,224,224])
                image=np.linspace(0,1,int(np.prod(shape)),dtype=np.float32).reshape(shape)
                out=s.run(None,{i.name:image})
                assert out and all(v.size and np.isfinite(v).all() for v in out)
                print(n,"synthetic inference passed",[(v.shape) for v in out],flush=True)
            if "florence2-embed" in n:
                out=s.run(None,{"input_ids":np.array([[0,2]],dtype=np.int64)})
                assert out[0].shape==(1,2,768) and np.isfinite(out[0]).all()
                print("Florence embedding inference passed",flush=True)
            if "florence2-encoder" in n:
                out=s.run(None,{"attention_mask":np.ones((1,4),dtype=np.int64),"inputs_embeds":np.linspace(-1,1,3072,dtype=np.float32).reshape(1,4,768)})
                assert out[0].shape==(1,4,768) and np.isfinite(out[0]).all()
                florence_hidden=out[0]
                print("Florence encoder inference passed",flush=True)
            if "mobilesam-encoder" in n:
                image=np.linspace(0,255,1024*1024*3,dtype=np.float32).reshape(1024,1024,3)
                sam_embedding=s.run(None,{"input_image":image})[0]
                assert sam_embedding.shape==(1,256,64,64) and np.isfinite(sam_embedding).all()
                print("MobileSAM encoder inference passed",flush=True)
            if "mobilesam-decoder" in n:
                assert sam_embedding is not None, "Encoder must run before decoder"
                out=s.run(None,{"image_embeddings":sam_embedding,
                    "point_coords":np.array([[[512,512],[0,0]]],dtype=np.float32),
                    "point_labels":np.array([[1,-1]],dtype=np.float32),
                    "mask_input":np.zeros((1,1,256,256),dtype=np.float32),
                    "has_mask_input":np.zeros(1,dtype=np.float32),
                    "orig_im_size":np.array([1024,1024],dtype=np.float32)})
                assert out and all(v.size and np.isfinite(v).all() for v in out)
                sam_embedding=None
                print("MobileSAM chained inference passed",[v.shape for v in out],flush=True)
            if "florence2-decoder-int8" in n:
                out=s.run(None,{"encoder_attention_mask":np.ones((1,4),dtype=np.int64),
                    "encoder_hidden_states":florence_hidden,
                    "inputs_embeds":np.zeros((1,16,768),dtype=np.float32)})
                assert out and all(v.size and np.isfinite(v).all() for v in out)
                decoder_outputs=dict(zip([o.name for o in s.get_outputs()],out))
                assert "logits" in decoder_outputs and decoder_outputs["logits"].ndim == 3, list(decoder_outputs)
                assert decoder_outputs["logits"].shape[0] == 1
                assert sum(name.startswith("present.") for name in decoder_outputs) == 24, list(decoder_outputs)
                for layer in range(6):
                    for area in ("encoder","decoder"):
                        for kind in ("key","value"):
                            name=f"present.{layer}.{area}.{kind}"
                            assert name in decoder_outputs and decoder_outputs[name].ndim == 4, name
                            assert decoder_outputs[name].shape[0] == 1 and decoder_outputs[name].shape[1] == 12
                            assert decoder_outputs[name].shape[3] == 64
                print("Florence decoder named outputs and 24 caches passed",flush=True)
                print("Florence decoder inference passed",flush=True)
            if "florence2-decoder-past" in n:
                feed={"encoder_attention_mask":np.ones((1,4),dtype=np.int64),
                      "inputs_embeds":np.zeros((1,16,768),dtype=np.float32)}
                for i in s.get_inputs():
                    if i.name.startswith("past_key_values."):
                        key=i.name.replace("past_key_values.","present.",1)
                        assert key in decoder_outputs, (key,list(decoder_outputs))
                        feed[i.name]=decoder_outputs[key]
                out=s.run(None,feed)
                assert out and all(v.size and np.isfinite(v).all() for v in out)
                assert "logits" in [o.name for o in s.get_outputs()], "Missing cached Florence logits"
                assert out[[o.name for o in s.get_outputs()].index("logits")].ndim == 3
                decoder_outputs.clear()
                print("Florence cached decoder inference passed",flush=True)
            count+=1;del s;gc.collect()
        p.unlink()
    assert count==12
    print("All 12 model sessions opened")
