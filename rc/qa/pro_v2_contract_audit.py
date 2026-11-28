import json,sys,zipfile,tempfile,pathlib,shutil
import onnxruntime as ort

EXPECTED={
"lab8-yolox-v1.onnx":{"images"},
"lab8-scene-v1.onnx":{"pixel_values"},
"lab8-depth-da3-base-int8-v2.onnx":{"pixel_values"},
"lab8-mobilesam-encoder-v2.onnx":{"input_image"},
"lab8-mobilesam-decoder-v2.onnx":{"image_embeddings","point_coords","point_labels","mask_input","has_mask_input","orig_im_size"},
"lab8-siglip2-base-512-v2.onnx":{"pixel_values"},
"lab8-dinov2-large-int8-v2.onnx":{"pixel_values"},
"lab8-florence2-vision-int8-v2.onnx":{"pixel_values"},
"lab8-florence2-encoder-int8-v2.onnx":{"attention_mask","inputs_embeds"},
"lab8-florence2-decoder-int8-v2.onnx":{"encoder_attention_mask","encoder_hidden_states","inputs_embeds"},
"lab8-florence2-embed-int8-v2.onnx":{"input_ids"},
}
past={"encoder_attention_mask","inputs_embeds"}
for layer in range(6):
    for area in ("decoder","encoder"):
        for kind in ("key","value"):
            past.add(f"past_key_values.{layer}.{area}.{kind}")
EXPECTED["lab8-florence2-decoder-past-int8-v2.onnx"]=past

with zipfile.ZipFile(sys.argv[1]) as z,tempfile.TemporaryDirectory() as d:
    root=pathlib.Path(d);report={}
    for name,expected in EXPECTED.items():
        p=root/name
        with z.open(name) as src,p.open("wb") as dst:shutil.copyfileobj(src,dst)
        s=ort.InferenceSession(str(p),providers=["CPUExecutionProvider"])
        actual={i.name for i in s.get_inputs()}
        assert actual==expected,(name,sorted(actual),sorted(expected))
        report[name]={"inputs":sorted(actual),"outputs":[o.name for o in s.get_outputs()]}
        del s;p.unlink()
    assert len(report)==12
    pathlib.Path(sys.argv[2]).write_text(json.dumps({"modelCount":12,"interfacesVerified":True,"models":report},indent=2))
    print("All 12 Pro V2 exported interfaces verified",flush=True)
