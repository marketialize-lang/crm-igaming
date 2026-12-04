import hashlib,hmac,json,os,time,urllib.request,uuid
body={"event_id":str(uuid.uuid4()),"type":"cadastro","occurred_at":"2026-12-04T12:00:00Z","player_id":"player-123"};raw=json.dumps(body,separators=(",",":"));ts=str(int(time.time()))
sig="sha256="+hmac.new(os.environ["CRM_SECRET"].encode(),f"{ts}.{raw}".encode(),hashlib.sha256).hexdigest()
req=urllib.request.Request(os.environ["CRM_URL"]+"/api/v1/events",data=raw.encode(),headers={"content-type":"application/json","x-brand-key":os.environ["CRM_PUBLIC_KEY"],"x-timestamp":ts,"x-signature":sig},method="POST")
with urllib.request.urlopen(req) as response:print(response.read().decode())
