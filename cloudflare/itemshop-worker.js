const API="https://itemshop.gg/api/v1";
const CORS={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Methods":"GET, OPTIONS","Access-Control-Allow-Headers":"Content-Type"};
const json=(data,status=200,headers={})=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8",...CORS,...headers}});
export default {async fetch(request,env,ctx){
 const url=new URL(request.url);
 if(request.method==="OPTIONS")return new Response(null,{status:204,headers:CORS});
 if(request.method!=="GET")return json({error:"Method not allowed"},405);
 if(url.pathname==="/health")return json({ok:true,service:"RaZe Rocket League Item Shop API"});
 let target,ttl=120;
 if(url.pathname==="/shop"){
  const date=url.searchParams.get("date");
  if(date){if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return json({error:"Date must use YYYY-MM-DD."},400);
   if(!env.ITEMSHOP_API_KEY)return json({error:"Historical access is not configured. Add ITEMSHOP_API_KEY as a Cloudflare secret."},503);
   target=API+"/history/rocket-league/"+date;ttl=3600;
  }else target=API+"/shop/rocket-league";
 }else if(url.pathname==="/history"){
  if(!env.ITEMSHOP_API_KEY)return json({error:"Historical access is not configured. Add ITEMSHOP_API_KEY as a Cloudflare secret."},503);
  target=API+"/history/rocket-league";ttl=3600;
 }else return json({error:"Not found. Use /shop, /shop?date=YYYY-MM-DD, /history or /health."},404);
 const key=new Request(url.toString(),request),cache=caches.default,cached=await cache.match(key);
 if(cached)return cached;
 const headers={"Accept":"application/json"};
 if(env.ITEMSHOP_API_KEY)headers.Authorization="Bearer "+env.ITEMSHOP_API_KEY;
 try{
  const upstream=await fetch(target,{headers}),body=await upstream.text();
  const response=new Response(body,{status:upstream.status,headers:{"Content-Type":upstream.headers.get("Content-Type")||"application/json",...CORS,"Cache-Control":"public, max-age="+ttl,"X-ItemShop-Source":"itemshop.gg"}});
  if(upstream.ok)ctx.waitUntil(cache.put(key,response.clone()));
  return response;
 }catch{return json({error:"Unable to reach itemshop.gg. Try again shortly."},502);}
}};
