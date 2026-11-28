"""Experimental conversion only; validate numerical parity before release."""
import sys
import onnx
from onnx import helper, TensorProto, checker

def repair(src, dst):
    model = onnx.load(src)
    graph = model.graph
    used = {v for n in graph.node for v in list(n.input)+list(n.output)}
    used.update(v.name for v in graph.initializer)
    serial = 0
    def fresh():
        nonlocal serial
        while True:
            serial += 1
            name = f"lab8_conv_repair_{serial}"
            if name not in used:
                used.add(name)
                return name
    nodes = []
    count = 0
    for n in graph.node:
        if n.op_type != "ConvInteger" or n.domain not in ("", "ai.onnx"):
            nodes.append(n)
            continue
        # ConvInteger computes convolution of zero-point-adjusted integer inputs.
        # Float32 accumulation may lose precision for large sums; parity is mandatory.
        x,w = n.input[:2]
        xf,wf = fresh(),fresh()
        nodes.extend([helper.make_node("Cast",[x],[xf],to=TensorProto.FLOAT),
                      helper.make_node("Cast",[w],[wf],to=TensorProto.FLOAT)])
        if len(n.input)>2 and n.input[2]:
            zp,adjusted=fresh(),fresh()
            nodes.extend([helper.make_node("Cast",[n.input[2]],[zp],to=TensorProto.FLOAT),
                          helper.make_node("Sub",[xf,zp],[adjusted])])
            xf=adjusted
        if len(n.input)>3 and n.input[3]:
            # Scalar zero points only: reject per-channel rather than broadcast incorrectly.
            init=next((t for t in graph.initializer if t.name==n.input[3]),None)
            if init is None or list(init.dims) not in ([],[1]):
                raise ValueError("Non-scalar weight zero point requires a dedicated conversion")
            zp,adjusted=fresh(),fresh()
            nodes.extend([helper.make_node("Cast",[n.input[3]],[zp],to=TensorProto.FLOAT),
                          helper.make_node("Sub",[wf,zp],[adjusted])])
            wf=adjusted
        out=fresh()
        conv=helper.make_node("Conv",[xf,wf],[out])
        conv.attribute.extend(n.attribute)
        nodes.extend([conv,helper.make_node("Cast",[out],list(n.output),to=TensorProto.INT32)])
        count+=1
    del graph.node[:]
    graph.node.extend(nodes)
    checker.check_model(model)
    onnx.save(model,dst)
    print(f"Converted {count} ConvInteger nodes; experimental, not release approved")
if __name__=="__main__":
    repair(*sys.argv[1:])
