const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const rooms = new Map();
const db=require('./db');
const queues=new Map();
const colors = ['coral','gold','mint','blue'];
const token = () => crypto.randomBytes(16).toString('hex');
function shuffle(a) { for(let i=a.length-1;i>0;i--){const j=crypto.randomInt(i+1);[a[i],a[j]]=[a[j],a[i]];} return a; }
function deck(){const d=[];for(const color of colors){d.push({color,rank:'0'});for(const rank of ['1','2','3','4','5','6','7','8','9','Skip','Reverse','Draw 2'])for(let i=0;i<2;i++)d.push({color,rank});}for(let i=0;i<4;i++)for(const rank of ['Wild','Wild 4'])d.push({color:'wild',rank});return shuffle(d);}
function draw(r){if(!r.deck.length && r.discard.length>1){const top=r.discard.pop();r.deck=shuffle(r.discard);r.discard=[top];}return r.deck.pop();}
function advance(r,n=1){r.turn=(r.turn+r.dir*n%r.players.length+r.players.length)%r.players.length;}
function start(r){r.roundId=crypto.randomUUID();r.deck=deck();r.discard=[];r.dir=1;r.turn=0;r.winner=null;for(const p of r.players){p.hand=[];for(let i=0;i<7;i++)p.hand.push(draw(r));}let c;do{c=draw(r);if(c.color==='wild'|| !/^\d$/.test(c.rank))r.deck.unshift(c);}while(c.color==='wild'|| !/^\d$/.test(c.rank));r.discard=[c];r.color=c.color;r.phase='playing';r.log='Game started. '+r.players[0].name+' goes first.';}
function normalizeStats(s){const n=v=>Number.isSafeInteger(v)&&v>=0?Math.min(v,1000000):0;const games=n(s?.games);return {games,wins:Math.min(n(s?.wins),games)};}
function snapshot(r,p){return {code:r.code,phase:r.phase,host:r.host===p.id,you:p.id,players:r.players.map(x=>({id:x.id,name:x.name,count:x.hand.length,stats:x.stats})),turn:r.turn,color:r.color,top:r.discard.at(-1)||null,hand:p.hand,log:r.log,winner:r.winner,dir:r.dir};}
function action(r,p,b){if(b.action==='start'){if(r.host!==p.id||r.players.length<2||r.phase==='playing')throw Error('Need the host and at least two players.');start(r);return;}
if(r.phase!=='playing'||r.players[r.turn]!==p)throw Error('It is not your turn.');
if(b.action==='draw'){const c=draw(r);if(c)p.hand.push(c);r.log=p.name+' drew a card.';advance(r);return;}
if(b.action!=='play')throw Error('Unknown move.');const i=b.index;if(!Number.isInteger(i)||i<0||i>=p.hand.length)throw Error('Invalid card.');const c=p.hand[i],top=r.discard.at(-1);if(c.color==='wild'&&!colors.includes(b.color))throw Error('Choose a color.');if(c.color!=='wild'&&c.color!==r.color&&c.rank!==top.rank)throw Error('Match the color or symbol.');if(c.rank==='Wild 4'&&p.hand.some(x=>x.color===r.color))throw Error('Wild 4 requires no matching color in your hand.');
p.hand.splice(i,1);r.discard.push(c);r.color=c.color==='wild'?b.color:c.color;r.log=p.name+' played '+c.rank+'.';if(!p.hand.length){r.phase='finished';r.winner=p.name;return;}
if(c.rank==='Reverse'){r.dir*=-1;if(r.players.length===2)advance(r);}
if(c.rank==='Skip')advance(r);
if(c.rank==='Draw 2'||c.rank==='Wild 4'){advance(r);const next=r.players[r.turn];const n=c.rank==='Draw 2'?2:4;for(let j=0;j<n;j++){const d=draw(r);if(d)next.hand.push(d);}r.log+=' '+next.name+' draws '+n+'.';}
advance(r);}

function respond(res,status,data){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));}
function withRoom(code,fn){const prev=queues.get(code)||Promise.resolve();const next=prev.catch(()=>{}).then(fn);queues.set(code,next);return next.finally(()=>{if(queues.get(code)===next)queues.delete(code);});}
function newPlayer(profile){return {id:token(),profileId:profile.id,name:profile.name,stats:profile.stats,hand:[]};}
function resumeFor(id){return [...rooms.values()].filter(r=>r.phase==='lobby'||r.phase==='playing').sort((a,b)=>b.last-a.last).map(r=>{const p=r.players.find(x=>x.profileId===id);return p?{code:r.code,id:p.id}:null;}).find(Boolean)||null;}
const safe=new Set(['Invalid player code.','That name is already taken. Log in with your player code or choose another name.','Enter a name.','Room unavailable.','Room is full.','Room expired. Create or join a room.','Need the host and at least two players.','It is not your turn.','Unknown move.','Invalid card.','Choose a color.','Match the color or symbol.','Wild 4 requires no matching color in your hand.','This profile is already at the table.']);
const server=http.createServer(async(req,res)=>{const url=new URL(req.url,'http://localhost');
if(req.method==='GET'&&url.pathname==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});return res.end(fs.readFileSync(path.join(__dirname,'index.html')));}
if(req.method!=='POST'||!url.pathname.startsWith('/api/'))return respond(res,404,{error:'Not found.'});
let raw='';try{for await(const chunk of req){raw+=chunk;if(raw.length>8192)return respond(res,413,{error:'Request too large.'});}
const b=raw?JSON.parse(raw):{};
if(url.pathname==='/api/leaderboard')return respond(res,200,{players:await db.leaderboard()});
if(url.pathname==='/api/profile/create'){const name=String(b.name||'').trim().replace(/[\u0000-\u001f\u007f]/g,'').slice(0,20);if(!name)throw Error('Enter a name.');const result=await db.createProfile(name,b.stats);return respond(res,200,result);}
if(url.pathname==='/api/profile/login'){const profile=await db.login(b.profileCode);return respond(res,200,{profile,resume:resumeFor(profile.id)});}
if(url.pathname==='/api/create'){const profile=await db.login(b.profileCode);let code;do{code=crypto.randomBytes(3).toString('hex').toUpperCase();}while(rooms.has(code));const p=newPlayer(profile);const r={code,host:p.id,players:[p],phase:'lobby',discard:[],last:Date.now(),log:'Waiting for friends.'};await db.saveRoom(r);rooms.set(code,r);return respond(res,200,{id:p.id,state:snapshot(r,p)});}
if(url.pathname==='/api/join'){const profile=await db.login(b.profileCode);const code=String(b.code||'').toUpperCase().trim();return await withRoom(code,async()=>{const r=rooms.get(code);if(!r)throw Error('Room unavailable.');const old=r.players.find(x=>x.profileId===profile.id);if(old)return respond(res,200,{id:old.id,state:snapshot(r,old)});if(r.phase!=='lobby')throw Error('Room unavailable.');if(r.players.length>=8)throw Error('Room is full.');const backup=structuredClone(r);const p=newPlayer(profile);r.players.push(p);r.last=Date.now();try{await db.saveRoom(r);}catch(e){rooms.set(code,backup);throw e;}return respond(res,200,{id:p.id,state:snapshot(r,p)});});}
const code=String(b.code||'');if(url.pathname==='/api/state'){const r=rooms.get(code),p=r?.players.find(x=>x.id===b.id);if(!p)throw Error('Room expired. Create or join a room.');return respond(res,200,{state:snapshot(r,p)});}
if(url.pathname==='/api/action')return await withRoom(code,async()=>{const r=rooms.get(code),p=r?.players.find(x=>x.id===b.id);if(!p)throw Error('Room expired. Create or join a room.');const backup=structuredClone(r);try{action(r,p,b);r.last=Date.now();const winner=r.phase==='finished'&&backup.phase==='playing'?p.profileId:null;await db.saveRoom(r,winner);}catch(e){rooms.set(code,backup);throw e;}return respond(res,200,{state:snapshot(r,p)});});
return respond(res,404,{error:'Not found.'});
}catch(e){return respond(res,400,{error:safe.has(e.message)?e.message:'Could not save or load the game. Please try again.'});}});
(async()=>{await db.init();for(const r of await db.loadRooms())rooms.set(r.code,r);const port=process.env.PORT||3000;server.listen(port,'0.0.0.0',()=>console.log('Prism Table is running on port '+port));})().catch(e=>{console.error('Database setup failed:',String(e.code||e.name).replace(/[^A-Za-z0-9_]/g,'').slice(0,40));process.exitCode=1;});
setInterval(()=>{for(const [code,r] of rooms)if(Date.now()-r.last>3*60*60*1000&&!queues.has(code))rooms.delete(code);},60000).unref();
