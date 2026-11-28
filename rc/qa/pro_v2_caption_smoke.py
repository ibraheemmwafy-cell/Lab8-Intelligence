import gc,json,pathlib,sys,tempfile,zipfile
import numpy as np
import onnxruntime as ort
from PIL import Image
from tokenizers import Tokenizer

TASK="<MORE_DETAILED_CAPTION>"
OFFICIAL_PROMPT="Describe with a paragraph what is shown in the image."

def sess(p):
    o=ort.SessionOptions();o.intra_op_num_threads=2
    return ort.InferenceSession(str(p),sess_options=o,providers=["CPUExecutionProvider"])

def bans(ids,n):
    if len(ids)<n-1:return set()
    prefix=ids[-(n-1):];out=set()
    for i in range(len(ids)-n+1):
        if ids[i:i+n-1]==prefix:out.add(ids[i+n-1])
    return out

def run(root,image_path,max_new=24):
    gen=json.loads((root/"florence2-generation_config.json").read_text())
    prep=json.loads((root/"florence2-preprocessor_config.json").read_text())
    assert gen["bos_token_id"]==0 and gen["eos_token_id"]==2
    assert gen["decoder_start_token_id"]==2 and gen["forced_bos_token_id"]==0
    assert gen["forced_eos_token_id"]==2 and gen["no_repeat_ngram_size"]==3 and gen["num_beams"]==3
    assert prep["image_seq_length"]==577
    assert prep["size"]=={"height":768,"width":768}
    prompt=OFFICIAL_PROMPT

    tok=Tokenizer.from_file(str(root/"florence2-tokenizer.json"))
    prompt_ids=tok.encode(prompt).ids
    assert prompt_ids[0]==0 and prompt_ids[-1]==2, prompt_ids[:3]+prompt_ids[-3:]

    im=Image.open(image_path).convert("RGB").resize((768,768),Image.Resampling.BICUBIC)
    pix=np.asarray(im,dtype=np.float32).transpose(2,0,1)/255.0
    mean=np.asarray([0.485,0.456,0.406],dtype=np.float32)[:,None,None]
    std=np.asarray([0.229,0.224,0.225],dtype=np.float32)[:,None,None]
    pix=((pix-mean)/std)[None]

    vision=sess(root/"lab8-florence2-vision-int8-v2.onnx")
    visual=vision.run(["last_hidden_state"],{"pixel_values":pix})[0] if "last_hidden_state" in [o.name for o in vision.get_outputs()] else vision.run(None,{"pixel_values":pix})[0]
    assert visual.shape==(1,577,768) and np.isfinite(visual).all(),visual.shape
    del vision,pix,im;gc.collect()

    embed=sess(root/"lab8-florence2-embed-int8-v2.onnx")
    text=embed.run(None,{"input_ids":np.asarray([prompt_ids],dtype=np.int64)})[0]
    assert text.shape==(1,len(prompt_ids),768)
    fused=np.concatenate([visual,text],axis=1).astype(np.float32,copy=False)
    del visual,text;gc.collect()

    enc=sess(root/"lab8-florence2-encoder-int8-v2.onnx")
    hidden=enc.run(None,{"attention_mask":np.ones((1,fused.shape[1]),dtype=np.int64),"inputs_embeds":fused})[0]
    assert hidden.shape==(1,fused.shape[1],768) and np.isfinite(hidden).all()
    del enc,fused;gc.collect()

    dec=sess(root/"lab8-florence2-decoder-int8-v2.onnx")
    num_beams=int(gen["num_beams"]);length_penalty=float(gen.get("length_penalty",1.0))
    early=bool(gen.get("early_stopping",True))
    beams=[([2,0],0.0,False)]
    generated=1
    while generated<max_new:
        expanded=[]
        for ids,score,finished in beams:
            if finished:
                expanded.append((ids,score,True));continue
            de=embed.run(None,{"input_ids":np.asarray([ids],dtype=np.int64)})[0]
            logits=dec.run(["logits"],{
                "encoder_attention_mask":np.ones((1,hidden.shape[1]),dtype=np.int64),
                "encoder_hidden_states":hidden,
                "inputs_embeds":de
            })[0][0,-1].astype(np.float64,copy=True)
            assert np.isfinite(logits).all()
            for token in bans(ids,3):
                if 0<=token<len(logits):logits[token]=-np.inf
            finite=np.isfinite(logits);assert finite.any()
            m=np.max(logits[finite]);logz=m+np.log(np.exp(logits[finite]-m).sum())
            k=min(num_beams,int(finite.sum()))
            candidates=np.argpartition(logits,-k)[-k:]
            candidates=candidates[np.argsort(logits[candidates])[::-1]]
            for nxt in candidates.tolist():
                expanded.append((ids+[int(nxt)],score+float(logits[nxt]-logz),int(nxt)==2))
        expanded.sort(key=lambda x:x[1],reverse=True)
        beams=expanded[:num_beams];generated+=1
        if early and all(item[2] for item in beams):break
    completed=[b for b in beams if b[2]] or beams
    ids,_,_=max(completed,key=lambda b:b[1]/(max(1,len(b[0])-1)**length_penalty))
    if ids[-1]!=2:ids=ids+[2]
    print("REAL_IMAGE_BEAM_SEARCH="+str(num_beams),flush=True)
    caption=tok.decode(ids,skip_special_tokens=True).strip()
    assert len(caption)>=4 and "<" not in caption and ">" not in caption,repr(caption)
    assert sum(c.isalpha() for c in caption)>=3,repr(caption)
    print("REAL_IMAGE_CAPTION="+caption,flush=True)
    print("REAL_IMAGE_GENERATED_IDS="+str(ids),flush=True)
    return caption

def validate_golden(caption,golden_path,image_path):
    if not golden_path:return
    data=json.loads(pathlib.Path(golden_path).read_text())
    key=pathlib.Path(image_path).name
    rules=data[key]
    normalized=caption.lower()
    for group in rules.get("requiredAny",[]):
        assert any(term.lower() in normalized for term in group),(key,group,caption)
    for term in rules.get("forbidden",[]):
        assert term.lower() not in normalized,(key,term,caption)
    print("REAL_IMAGE_GOLDEN_CONCEPTS=PASS",flush=True)

def main(package,image):
    wanted={
      "lab8-florence2-vision-int8-v2.onnx","lab8-florence2-encoder-int8-v2.onnx",
      "lab8-florence2-decoder-int8-v2.onnx","lab8-florence2-embed-int8-v2.onnx",
      "florence2-tokenizer.json","florence2-generation_config.json","florence2-preprocessor_config.json"
    }
    with tempfile.TemporaryDirectory() as d,zipfile.ZipFile(package) as z:
        root=pathlib.Path(d)
        for name in wanted:
            assert name in z.namelist(),name;z.extract(name,root)
        caption=run(root,image)
        validate_golden(caption,sys.argv[3] if len(sys.argv)>3 else None,image)

if __name__=="__main__":main(sys.argv[1],sys.argv[2])
