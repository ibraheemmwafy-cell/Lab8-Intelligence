import json,sys,zipfile
import regex
from tokenizers import Tokenizer

PATTERN=regex.compile(r"'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+")

def byte_maps():
    used=set(range(33,127))|set(range(161,173))|set(range(174,256))
    nxt=256;enc={};dec={}
    for b in range(256):
        cp=b if b in used else nxt
        if b not in used:nxt+=1
        enc[b]=chr(cp);dec[cp]=b
    return enc,dec

def find_bytelevel(node):
    if not node:return None
    if node.get("type")=="ByteLevel":return node
    if node.get("type")=="Sequence":
        for child in node.get("pretokenizers",[]):
            found=find_bytelevel(child)
            if found:return found
    return None

class JavaLike:
    def __init__(self,data):
        model=data["model"];assert model["type"]=="BPE"
        self.vocab={k:int(v) for k,v in model["vocab"].items()}
        self.inverse={v:k for k,v in self.vocab.items()}
        self.ranks={}
        for rank,row in enumerate(model["merges"]):
            if isinstance(row,list):a,b=row
            else:a,b=row.split(" ",1)
            self.ranks[(a,b)]=rank
        self.added={};self.special=set()
        for item in data.get("added_tokens",[]):
            value=item["content"];idx=int(item["id"])
            self.added[value]=idx;self.inverse[idx]=value
            if item.get("special",False):self.special.add(value)
        self.longest=sorted(self.added,key=len,reverse=True)
        pre=find_bytelevel(data.get("pre_tokenizer"))
        assert pre is not None
        self.prefix=bool(pre.get("add_prefix_space",False))
        self.use_regex=bool(pre.get("use_regex",True))
        self.enc,self.dec=byte_maps()
        unk=model.get("unk_token")
        self.unk=self.vocab.get(unk,-1) if unk else -1

    def piece(self,text):
        symbols=[self.enc[b] for b in text.encode("utf-8")]
        while len(symbols)>1:
            best=None
            for i in range(len(symbols)-1):
                rank=self.ranks.get((symbols[i],symbols[i+1]))
                if rank is not None and (best is None or rank<best[0]):best=(rank,i)
            if best is None:break
            i=best[1];symbols[i:i+2]=[symbols[i]+symbols[i+1]]
        out=[]
        for symbol in symbols:
            idx=self.vocab.get(symbol,self.unk)
            assert idx>=0,("missing token",repr(symbol))
            out.append(idx)
        return out

    def encode(self,source):
        text=(" "+source) if self.prefix and not source.startswith(" ") else source
        out=[];at=0
        while at<len(text):
            found=None
            for token in self.longest:
                if text.startswith(token,at):found=token;break
            if found is not None:
                out.append(self.added[found]);at+=len(found);continue
            nxt=len(text)
            for token in self.longest:
                pos=text.find(token,at)
                if pos>=0:nxt=min(nxt,pos)
            ordinary=text[at:nxt];assert ordinary
            chunks=[m.group(0) for m in PATTERN.finditer(ordinary)] if self.use_regex else [ordinary]
            assert "".join(chunks)==ordinary,(ordinary,chunks)
            for chunk in chunks:out.extend(self.piece(chunk))
            at=nxt
        return out

    def decode(self,ids,skip_special):
        raw=bytearray();parts=[]
        def flush():
            nonlocal raw
            if raw:parts.append(raw.decode("utf-8"));raw=bytearray()
        for idx in ids:
            token=self.inverse[idx]
            if token in self.added:
                flush()
                if not skip_special or token not in self.special:parts.append(token)
            else:
                for ch in token:raw.append(self.dec[ord(ch)])
        flush()
        return "".join(parts)

with zipfile.ZipFile(sys.argv[1]) as z:
    data=json.loads(z.read("florence2-tokenizer.json"))
    ref=Tokenizer.from_str(json.dumps(data))
    java=JavaLike(data)
    cases=[
      "Describe with a paragraph what is shown in the image.",
      "A living room, wide-angle.",
      "Soft daylight & natural stone.",
      "مرحبا بالعالم",
      "تصميم داخلي حديث بإضاءة طبيعية",
      "  two spaces and punctuation?!",
    ]
    for text in cases:
        expected=ref.encode(text,add_special_tokens=False).ids
        actual=java.encode(text)
        assert actual==expected,(text,actual,expected)
        assert java.decode(actual,False)==ref.decode(expected,skip_special_tokens=False),(text,java.decode(actual,False),ref.decode(expected,skip_special_tokens=False))
        print("TOKENIZER_MATCH",repr(text),len(actual),flush=True)
    special_cases=[t["content"] for t in data.get("added_tokens",[]) if t.get("special")][:6]
    for token in special_cases:
        expected=ref.encode(token,add_special_tokens=False).ids
        actual=java.encode(token)
        assert actual==expected,(token,actual,expected)
        assert java.decode(actual,True)==ref.decode(expected,skip_special_tokens=True),(token,java.decode(actual,True),ref.decode(expected,skip_special_tokens=True))
    print("Florence Android ByteLevel BPE contract matches pinned tokenizer",flush=True)
