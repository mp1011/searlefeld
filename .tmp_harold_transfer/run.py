import json, pathlib, subprocess, sys
root=pathlib.Path(__file__).parent
out=pathlib.Path(r"C:\Users\mwpas\source\repos\mp1011\searlefeld\agent_docs\comic_notes\reference_images\character\secondary\harold")
for t in json.loads((root/"transfers.json").read_text(encoding="utf-8")):
    dest=out/t["file_name"]
    subprocess.run([sys.executable,str(root/"library_file_transfer.py"),"materialize",str(dest)],input=json.dumps(t),text=True,check=True)
    print(f"{dest.name}: {dest.stat().st_size} bytes")

