import tempfile
from pathlib import Path
import numpy as np
import onnx
from onnx import helper as h, TensorProto as T
import onnxruntime as ort
from repair_pro_v2_conv import repair

def test():
    rng=np.random.default_rng(42)
    for channels in (1,3,16,64):
        x=rng.integers(0,256,(1,channels,12,12),dtype=np.uint8)
        w=rng.integers(-128,128,(4,channels,3,3),dtype=np.int8)
        for xz,wz in ((0,0),(127,-3),(255,127)):
            g=h.make_graph([h.make_node("ConvInteger",["x","w","xz","wz"],["y"])],"test",
                [h.make_tensor_value_info("x",T.UINT8,list(x.shape))],
                [h.make_tensor_value_info("y",T.INT32,[1,4,10,10])],
                [onnx.numpy_helper.from_array(w,"w"),onnx.numpy_helper.from_array(np.array(xz,dtype=np.uint8),"xz"),onnx.numpy_helper.from_array(np.array(wz,dtype=np.int8),"wz")])
            m=h.make_model(g,opset_imports=[h.make_opsetid("",13)],ir_version=9)
            with tempfile.TemporaryDirectory() as d:
                a,b=Path(d)/"a.onnx",Path(d)/"b.onnx"
                onnx.save(m,a);repair(str(a),str(b))
                y=ort.InferenceSession(str(b),providers=["CPUExecutionProvider"]).run(None,{"x":x})[0]
                ref=np.empty_like(y)
                for i in range(10):
                    for j in range(10):
                        ref[0,:,i,j]=((x[0,:,i:i+3,j:j+3].astype(np.int64)-xz)[None]*(w.astype(np.int64)-wz)).sum(axis=(1,2,3))
                np.testing.assert_array_equal(y,ref)
    print("12 exact reference convolution cases passed")
if __name__=="__main__":
    test()
