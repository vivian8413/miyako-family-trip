import { createClient } from "npm:@supabase/supabase-js@2.49.4";
const url=Deno.env.get("SUPABASE_URL")!, service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
const bucket="travel-wall-originals";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"apikey,authorization,content-type,x-client-info","Access-Control-Allow-Methods":"POST,OPTIONS","Cache-Control":"no-store"};
const json=(x:unknown,status=200)=>new Response(JSON.stringify(x),{status,headers:{...cors,"Content-Type":"application/json"}});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const types=new Set(["image/jpeg","image/png","image/webp","image/gif","image/heic","image/heif","image/avif","image/tiff","image/bmp"]);
const max=50*1024*1024;
async function ensureBucket(){
 const {data,error}=await db.storage.getBucket(bucket);
 if(data){if(data.public)throw new Error("bucket_not_private");return}
 if(error){const result=await db.storage.createBucket(bucket,{public:false,fileSizeLimit:max,allowedMimeTypes:[...types]});if(result.error){const retry=await db.storage.getBucket(bucket);if(!retry.data||retry.data.public)throw result.error}}
}
const hash=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,"0")).join("");
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response(null,{headers:cors});
 if(req.method!=="POST")return json({error:"method"},405);
 try{
 const b=await req.json();const trip=String(b.trip||"").toLowerCase(),device=String(b.device||"");
 if(!uuid.test(trip)||!(/^[0-9a-f]{64}$/.test(device)))return json({error:"invalid_session"},400);
 const check=await db.rpc("travel_read",{p_token:trip});if(check.error)throw check.error;if(!check.data)return json({error:"invalid_trip"},403);
 const owner=await hash(trip+":"+device);
 await ensureBucket();
 const storage=db.storage.from(bucket),table=()=>db.from("travel_wall_photos");
 const action=b.action;
 if(action==="list"){
  const offset=Math.max(0,Math.min(100000,Number(b.offset)||0));
  const {data,error}=await table().select("id,nickname,filename,mime,bytes,object_path,owner_hash,created_at,caption,travel_wall_likes(owner_hash)").eq("trip_token",trip).eq("ready",true).order("created_at",{ascending:false}).order("id").range(offset,offset+79);if(error)throw error;
  const signed=data.length?await storage.createSignedUrls(data.map(x=>x.object_path),3600):{data:[],error:null};if(signed.error)throw signed.error;
  const signedMap=new Map((signed.data||[]).map(x=>[x.path,x.signedUrl]));
  return json({photos:data.map(({object_path,owner_hash,travel_wall_likes,...x})=>({...x,mine:owner_hash===owner,likes:travel_wall_likes.length,liked:travel_wall_likes.some(l=>l.owner_hash===owner),url:signedMap.get(object_path)||null})),more:data.length===80});
 }
 if(action==="prepare"){
  const nickname=String(b.nickname||"").trim().slice(0,60),filename=String(b.filename||"").replace(/[\x00-\x1f\x7f/\\]/g,"_").trim().slice(0,220),mime=String(b.mime||"").toLowerCase(),bytes=Number(b.bytes);
  if(!nickname||!filename||!types.has(mime)||!Number.isSafeInteger(bytes)||bytes<1||bytes>max)return json({error:"invalid_photo"},400);
  const id=crypto.randomUUID(),ext=({"image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/gif":"gif","image/heic":"heic","image/heif":"heif","image/avif":"avif","image/tiff":"tiff","image/bmp":"bmp"} as Record<string,string>)[mime],object_path=trip+"/"+id+"/original."+ext;
  const signed=await storage.createSignedUploadUrl(object_path,{upsert:false});if(signed.error)throw signed.error;
  const row=await table().insert({id,trip_token:trip,owner_hash:owner,nickname,filename,mime,bytes,object_path,caption:String(b.caption||"").trim().slice(0,42)});if(row.error)throw row.error;
  return json({id,url:signed.data.signedUrl});
 }
 if(!uuid.test(String(b.id||"")))return json({error:"invalid_photo"},400);
 const {data:row,error}=await table().select("*").eq("trip_token",trip).eq("id",b.id).maybeSingle();if(error)throw error;if(!row)return json({error:"not_found"},404);
 if(action==="finish"||action==="delete"){
  if(row.owner_hash!==owner)return json({error:"not_owner"},403);
  if(action==="finish"){
   if(row.ready)return json({ok:true});
   const slash=row.object_path.lastIndexOf("/"),folder=row.object_path.slice(0,slash),name=row.object_path.slice(slash+1);
   const result=await storage.list(folder,{search:name,limit:10});if(result.error)throw result.error;
   const obj=result.data.find(x=>x.name===name);
   if(!obj||Number(obj.metadata?.size)!==Number(row.bytes)||String(obj.metadata?.mimetype||"").toLowerCase()!==row.mime)return json({error:"upload_incomplete"},409);
   const saved=await table().update({ready:true}).eq("id",row.id).eq("trip_token",trip).eq("owner_hash",owner);if(saved.error)throw saved.error;
   return json({ok:true});
  }
  const removed=await storage.remove([row.object_path]);if(removed.error)throw removed.error;
  const deleted=await table().delete().eq("id",row.id).eq("trip_token",trip).eq("owner_hash",owner);if(deleted.error)throw deleted.error;
  return json({ok:true});
 }
 if(action==="like"&&row.ready){
  if(typeof b.liked!=="boolean")return json({error:"invalid_action"},400);
  const likes=db.from("travel_wall_likes");
  const result=b.liked?await likes.upsert({photo_id:row.id,owner_hash:owner},{onConflict:"photo_id,owner_hash",ignoreDuplicates:true}):await likes.delete().eq("photo_id",row.id).eq("owner_hash",owner);
  if(result.error)throw result.error;
  const count=await db.from("travel_wall_likes").select("photo_id",{count:"exact",head:true}).eq("photo_id",row.id);if(count.error)throw count.error;
  return json({liked:b.liked,likes:count.count||0});
 }
 if(action==="download"&&row.ready){
  const signed=await storage.createSignedUrl(row.object_path,300,{download:row.filename});if(signed.error)throw signed.error;return json({url:signed.data.signedUrl});
 }
 return json({error:"invalid_action"},400);
 }catch(e){console.error("travel-wall",e instanceof Error?e.message:"operation_failed");return json({error:"server_error"},500)}
});
