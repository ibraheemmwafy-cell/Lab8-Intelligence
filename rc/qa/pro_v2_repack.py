import zipfile,json,hashlib,sys,tempfile,pathlib,shutil
from repair_pro_v2_conv import repair
def repack(src,dst):
    with tempfile.TemporaryDirectory() as d,zipfile.ZipFile(src) as z:
        root=pathlib.Path(d)
        m=json.loads(z.read("manifest.json"))
        name="lab8-florence2-vision-int8-v2.onnx"
        assert len(z.namelist())==len(set(z.namelist()))
        for n in z.namelist():
            assert pathlib.Path(n).name==n and n not in (".","..")
            with z.open(n) as a,(root/n).open("wb") as b: shutil.copyfileobj(a,b)
        for f in m["files"]:
            p=root/f["name"]
            with p.open("rb") as a: assert hashlib.file_digest(a,"sha256").hexdigest()==f["sha256"]
            assert p.stat().st_size==f["bytes"]
        repair(str(root/name),str(root/"repaired.onnx"))
        (root/"repaired.onnx").replace(root/name)
        for f in m["files"]:
            if f["name"]==name:
                p=root/name
                with p.open("rb") as a: f["sha256"]=hashlib.file_digest(a,"sha256").hexdigest()
                f["bytes"]=p.stat().st_size
        listed={f["name"] for f in m["files"]}
        required_notices={"LICENSE-YOLOX.txt","LICENSE-CLIP.txt","LICENSE-DEPTH-ANYTHING-3.txt","LICENSE-MOBILE-SAM.txt","LICENSE-FLORENCE2.txt","THIRD_PARTY_NOTICES.txt"}
        assert required_notices.issubset({p.name for p in root.iterdir()})
        for p in sorted(root.iterdir()):
            if p.name in required_notices:
                assert p.stat().st_size>0
                if p.name not in listed:
                    with p.open("rb") as a: digest=hashlib.file_digest(a,"sha256").hexdigest()
                    m["files"].append({"name":p.name,"role":"license-notice","sha256":digest,"bytes":p.stat().st_size})
            elif p.name!="manifest.json":
                assert p.name in listed, "Unexpected package file: "+p.name
        m["experimentalRepair"]=True
        (root/"manifest.json").write_text(json.dumps(m,indent=2))
        with zipfile.ZipFile(dst,"w",zipfile.ZIP_DEFLATED) as out:
            for p in sorted(root.iterdir()):
                info=zipfile.ZipInfo(p.name,date_time=(2026,1,1,0,0,0))
                info.compress_type=zipfile.ZIP_DEFLATED
                info.external_attr=0o100644 << 16
                with p.open("rb") as a,out.open(info,"w",force_zip64=True) as b:
                    shutil.copyfileobj(a,b)
if __name__=="__main__": repack(*sys.argv[1:])
