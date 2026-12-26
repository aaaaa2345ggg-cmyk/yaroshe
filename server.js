const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const rooms = new Map();
const colors = ['coral','gold','mint','blue'];
const token = () => crypto.randomBytes(16).toString('hex');
function shuffle(a) { for(let i=a.length-1;i>0;i--){const j=crypto.randomInt(i+1);[a[i],a[j]]=[a[j],a[i]];} return a; }
function deck(){const d=[];for(const color of colors){d.push({color,rank:'0'});for(const rank of ['1','2','3','4','5','6','7','8','9','Skip','Reverse','Draw 2'])for(let i=0;i<2;i++)d.push({color,rank});}for(let i=0;i<4;i++)for(const rank of ['Wild','Wild 4'])d.push({color:'wild',rank});return shuffle(d);}
function draw(r){if(!r.deck.length && r.discard.length>1){const top=r.discard.pop();r.deck=shuffle(r.discard);r.discard=[top];}return r.deck.pop();}
function advance(r,n=1){r.turn=(r.turn+r.dir*n%r.players.length+r.players.length)%r.players.length;}
function start(r){r.deck=deck();r.discard=[];r.dir=1;r.turn=0;r.winner=null;for(const p of r.players){p.hand=[];for(let i=0;i<7;i++)p.hand.push(draw(r));}let c;do{c=draw(r);if(c.color==='wild'|| !/^\d$/.test(c.rank))r.deck.unshift(c);}while(c.color==='wild'|| !/^\d$/.test(c.rank));r.discard=[c];r.color=c.color;r.phase='playing';r.log='Game started. '+r.players[0].name+' goes first.';}
function normalizeStats(s){const n=v=>Number.isSafeInteger(v)&&v>=0?Math.min(v,1000000):0;const games=n(s?.games);return {games,wins:Math.min(n(s?.wins),games)};}
function snapshot(r,p){return {code:r.code,phase:r.phase,host:r.host===p.id,you:p.id,players:r.players.map(x=>({id:x.id,name:x.name,count:x.hand.length,stats:x.stats})),turn:r.turn,color:r.color,top:r.discard.at(-1)||null,hand:p.hand,log:r.log,winner:r.winner,dir:r.dir};}
function action(r,p,b){if(b.action==='start'){if(r.host!==p.id||r.players.length<2||r.phase==='playing')throw Error('Need the host and at least two players.');start(r);return;}
if(r.phase!=='playing'||r.players[r.turn]!==p)throw Error('It is not your turn.');
if(b.action==='draw'){const c=draw(r);if(c)p.hand.push(c);r.log=p.name+' drew a card.';advance(r);return;}
if(b.action!=='play')throw Error('Unknown move.');const i=b.index;if(!Number.isInteger(i)||i<0||i>=p.hand.length)throw Error('Invalid card.');const c=p.hand[i],top=r.discard.at(-1);if(c.color==='wild'&&!colors.includes(b.color))throw Error('Choose a color.');if(c.color!=='wild'&&c.color!==r.color&&c.rank!==top.rank)throw Error('Match the color or symbol.');if(c.rank==='Wild 4'&&p.hand.some(x=>x.color===r.color))throw Error('Wild 4 requires no matching color in your hand.');
p.hand.splice(i,1);r.discard.push(c);r.color=c.color==='wild'?b.color:c.color;r.log=p.name+' played '+c.rank+'.';if(!p.hand.length){r.phase='finished';r.winner=p.name;for(const player of r.players){player.stats.games++;if(player===p)player.stats.wins++;}return;}
if(c.rank==='Reverse'){r.dir*=-1;if(r.players.length===2)advance(r);}
if(c.rank==='Skip')advance(r);
if(c.rank==='Draw 2'||c.rank==='Wild 4'){advance(r);const next=r.players[r.turn];const n=c.rank==='Draw 2'?2:4;for(let j=0;j<n;j++){const d=draw(r);if(d)next.hand.push(d);}r.log+=' '+next.name+' draws '+n+'.';}
advance(r);}
function respond(res,status,data){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));}
const server=http.createServer(async(req,res)=>{const url=new URL(req.url,'http://localhost');if(req.method==='GET'&&url.pathname==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(fs.readFileSync(path.join(__dirname,'index.html')));}
if(!url.pathname.startsWith('/api/'))return respond(res,404,{error:'Not found'});
let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>4096)return respond(res,413,{error:'Request too large'});}
try{const b=raw?JSON.parse(raw):{};if(url.pathname==='/api/create'&&req.method==='POST'){const name=String(b.name||'').trim().slice(0,20);if(!name)throw Error('Enter a name.');let code;do{code=crypto.randomBytes(3).toString('hex').toUpperCase();}while(rooms.has(code));const p={id:token(),name,hand:[],stats:normalizeStats(b.stats)};const r={code,host:p.id,players:[p],phase:'lobby',discard:[],last:Date.now(),log:'Waiting for friends.'};rooms.set(code,r);return respond(res,200,{id:p.id,state:snapshot(r,p)});}
if(url.pathname==='/api/join'&&req.method==='POST'){const r=rooms.get(String(b.code||'').toUpperCase().trim());if(!r||r.phase!=='lobby')throw Error('Room unavailable.');if(r.players.length>=8)throw Error('Room is full.');const name=String(b.name||'').trim().slice(0,20);if(!name)throw Error('Enter a name.');const p={id:token(),name,hand:[],stats:normalizeStats(b.stats)};r.players.push(p);r.last=Date.now();return respond(res,200,{id:p.id,state:snapshot(r,p)});}
const r=rooms.get(b.code),p=r?.players.find(x=>x.id===b.id);if(!p)throw Error('Room expired. Join again.');r.last=Date.now();if(url.pathname==='/api/action'&&req.method==='POST')action(r,p,b);else if(url.pathname!=='/api/state')throw Error('Unknown request.');return respond(res,200,{state:snapshot(r,p)});
}catch(e){return respond(res,400,{error:e.message});}});
setInterval(()=>{for(const [code,r] of rooms)if(Date.now()-r.last>3*60*60*1000)rooms.delete(code);},60000).unref();
const port=process.env.PORT||3000;server.listen(port,'0.0.0.0',()=>console.log('Prism Table is running at http://localhost:'+port));
