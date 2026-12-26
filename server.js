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

function bjDeck(){const d=[];for(const suit of ['spades','hearts','diamonds','clubs'])for(const rank of ['A','2','3','4','5','6','7','8','9','10','J','Q','K'])d.push({rank,suit});return shuffle(d);}
function bjValue(hand){let n=0,aces=0;for(const c of hand){if(c.rank==='A'){n+=11;aces++;}else n+=['J','Q','K'].includes(c.rank)?10:Number(c.rank);}while(n>21&&aces){n-=10;aces--;}return n;}
function bjNatural(hand){return hand.length===2&&bjValue(hand)===21;}
function bjSettle(r){if(r.players.some(p=>bjValue(p.bjHand)<=21)){while(bjValue(r.dealer)<17)r.dealer.push(r.bjDeck.pop());}
const dealer=bjValue(r.dealer),natural=bjNatural(r.dealer);
for(const p of r.players){const n=bjValue(p.bjHand),ownNatural=bjNatural(p.bjHand);let payout=0;
if(n>21){p.bjResult='loss';p.bjNote='Bust';}
else if(natural){if(ownNatural){p.bjResult='push';p.bjNote='Push';payout=p.bet;}else{p.bjResult='loss';p.bjNote='Dealer blackjack';}}
else if(ownNatural){p.bjResult='win';p.bjNote='Blackjack';payout=Math.floor(p.bet*2.5);}
else if(dealer>21||n>dealer){p.bjResult='win';p.bjNote='Win';payout=p.bet*2;}
else if(n===dealer){p.bjResult='push';p.bjNote='Push';payout=p.bet;}
else{p.bjResult='loss';p.bjNote='Dealer wins';}
p.tokens+=payout;p.bjStatus='done';}
r.phase='finished';r.turn=-1;r.winner=r.players.filter(p=>p.bjResult==='win').map(p=>p.name).join(', ')||null;r.log='Blackjack round complete. Results saved.';}
function bjNext(r){for(let i=r.turn+1;i<r.players.length;i++){if(r.players[i].bjStatus==='ready'){r.turn=i;return;}}bjSettle(r);}
function bjDeal(r){r.bjDeck=bjDeck();r.dealer=[];for(let i=0;i<2;i++){for(const p of r.players)p.bjHand.push(r.bjDeck.pop());r.dealer.push(r.bjDeck.pop());}
for(const p of r.players){p.tokens-=p.bet;p.bjStatus=bjNatural(p.bjHand)?'done':'ready';}
r.phase='blackjack';r.turn=-1;if(bjNatural(r.dealer))bjSettle(r);else bjNext(r);}
function blackjackAction(r,p,b){if(b.action==='start'){if(r.host!==p.id||!['lobby','finished'].includes(r.phase))throw Error('Wait for the current round.');r.roundId=crypto.randomUUID();r.phase='betting';r.turn=-1;r.dealer=[];r.bjDeck=[];r.winner=null;for(const x of r.players){x.bet=0;x.bjHand=[];x.bjResult=null;x.bjNote='';x.bjStatus='waiting';}r.log='Choose your token bet.';return;}
if(b.action==='bet'){if(r.phase!=='betting'||p.bet)throw Error('Wait for the current round.');if(!Number.isInteger(b.amount)||b.amount<1||b.amount>p.tokens)throw Error('Choose a valid token amount.');p.bet=b.amount;p.bjStatus='bet ready';if(r.players.every(x=>x.bet>0))bjDeal(r);return;}
if(r.phase!=='blackjack'||r.players[r.turn]!==p)throw Error('It is not your turn.');
if(b.action==='hit'){p.bjHand.push(r.bjDeck.pop());if(bjValue(p.bjHand)>=21){p.bjStatus='done';bjNext(r);}return;}
if(b.action==='stand'){p.bjStatus='done';bjNext(r);return;}throw Error('Unknown move.');}

function snapshot(r,p){return {solo:!!r.solo,mode:r.mode||'uno',dealer:r.mode==='blackjack'?(r.phase==='finished'?r.dealer:[r.dealer?.[0]||null,null]):undefined,dealerValue:r.mode==='blackjack'&&r.phase==='finished'?bjValue(r.dealer):undefined,code:r.code,phase:r.phase,host:r.host===p.id,you:p.id,players:r.players.map(x=>({id:x.id,name:x.name,bot:!!x.bot,count:x.hand.length,stats:x.stats,...(r.mode==='blackjack'?{tokens:x.tokens,bet:x.bet||0,bjHand:x.bjHand||[],bjValue:bjValue(x.bjHand||[]),bjStatus:x.bjStatus,bjResult:x.bjResult,bjNote:x.bjNote}:{})})),turn:r.turn,color:r.color,top:r.discard.at(-1)||null,hand:p.hand,log:r.log,winner:r.winner,dir:r.dir};}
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
function computerMove(r){
if(r.phase!=='playing'||!r.players[r.turn]?.bot)return;
const p=r.players[r.turn],legal=p.hand.map((c,i)=>({c,i})).filter(({c})=>c.color==='wild'?(c.rank!=='Wild 4'||!p.hand.some(x=>x.color===r.color)):(c.color===r.color||c.rank===r.discard.at(-1)?.rank));
if(!legal.length){action(r,p,{action:'draw'});return;}
const pick=legal[crypto.randomInt(legal.length)];
const color=colors.slice().sort((a,b)=>p.hand.filter(c=>c.color===b).length-p.hand.filter(c=>c.color===a).length)[0];
action(r,p,{action:'play',index:pick.i,color});
}
function newPlayer(profile){return {id:token(),profileId:profile.id,name:profile.name,stats:profile.stats,tokens:profile.tokens,nextClaimAt:profile.nextClaimAt,hand:[]};}
function resumeFor(id){return [...rooms.values()].filter(r=>['lobby','playing','betting','blackjack'].includes(r.phase)).sort((a,b)=>b.last-a.last).map(r=>{const p=r.players.find(x=>x.profileId===id);return p?{code:r.code,id:p.id}:null;}).find(Boolean)||null;}
const safe=new Set(['Tokens are not ready yet.','Tokens are not ready yet.','Finish your Blackjack round before claiming tokens.','A player is already in another Blackjack round.','Wait for the current round.','Choose a valid token amount.','Invalid player code.','That name is already taken. Log in with your player code or choose another name.','Enter a name.','Room unavailable.','Room is full.','Room expired. Create or join a room.','Need the host and at least two players.','It is not your turn.','Unknown move.','Invalid card.','Choose a color.','Match the color or symbol.','Wild 4 requires no matching color in your hand.','This profile is already at the table.']);
const server=http.createServer(async(req,res)=>{const url=new URL(req.url,'http://localhost');
if(req.method==='GET'&&url.pathname==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});return res.end(fs.readFileSync(path.join(__dirname,'index.html')));}
if(req.method!=='POST'||!url.pathname.startsWith('/api/'))return respond(res,404,{error:'Not found.'});
let raw='';try{for await(const chunk of req){raw+=chunk;if(raw.length>8192)return respond(res,413,{error:'Request too large.'});}
const b=raw?JSON.parse(raw):{};
if(url.pathname==='/api/tokens/claim'){const profile=await db.login(b.profileCode);const active=[...rooms.values()].filter(r=>r.mode==='blackjack'&&['betting','blackjack'].includes(r.phase)&&r.players.some(p=>p.profileId===profile.id));if(active.some(r=>r.phase==='blackjack'||r.players.find(p=>p.profileId===profile.id).bet>0))throw Error('Finish your Blackjack round before claiming tokens.');const updated=await db.claimTokens(profile.id);for(const r of active){const p=r.players.find(x=>x.profileId===profile.id);p.tokens=updated.tokens;p.nextClaimAt=updated.nextClaimAt;await db.saveRoom(r);}return respond(res,200,{profile:updated});}
if(url.pathname==='/api/leaderboard')return respond(res,200,{players:await db.leaderboard()});
if(url.pathname==='/api/profile/create'){const name=String(b.name||'').trim().replace(/[\u0000-\u001f\u007f]/g,'').slice(0,20);if(!name)throw Error('Enter a name.');const result=await db.createProfile(name,b.stats);return respond(res,200,result);}
if(url.pathname==='/api/profile/login'){const profile=await db.login(b.profileCode);return respond(res,200,{profile,resume:resumeFor(profile.id)});}
if(url.pathname==='/api/create'){const profile=await db.login(b.profileCode);let code;do{code=crypto.randomBytes(3).toString('hex').toUpperCase();}while(rooms.has(code));const p=newPlayer(profile);const r={code,mode:b.mode==='blackjack'?'blackjack':'uno',host:p.id,players:[p],phase:'lobby',discard:[],last:Date.now(),log:'Waiting for friends.'};
if(b.solo===true&&r.mode==='blackjack'){r.solo=true;blackjackAction(r,p,{action:'start'});}
if(b.solo===true&&r.mode==='uno'){r.solo=true;for(const name of ['Nova','Pixel'])r.players.push({id:token(),name,bot:true,hand:[]});start(r);r.botAt=Date.now()+1200;}
await db.saveRoom(r);rooms.set(code,r);return respond(res,200,{id:p.id,state:snapshot(r,p)});}
if(url.pathname==='/api/join'){const profile=await db.login(b.profileCode);const code=String(b.code||'').toUpperCase().trim();return await withRoom(code,async()=>{const r=rooms.get(code);if(!r)throw Error('Room unavailable.');const old=r.players.find(x=>x.profileId===profile.id);if(old)return respond(res,200,{id:old.id,state:snapshot(r,old)});if(r.solo||r.phase!=='lobby')throw Error('Room unavailable.');if(r.players.length>=8)throw Error('Room is full.');const backup=structuredClone(r);const p=newPlayer(profile);r.players.push(p);r.last=Date.now();try{await db.saveRoom(r);}catch(e){rooms.set(code,backup);throw e;}return respond(res,200,{id:p.id,state:snapshot(r,p)});});}
const code=String(b.code||'');if(url.pathname==='/api/state')return await withRoom(code,async()=>{
const r=rooms.get(code),p=r?.players.find(x=>x.id===b.id);
if(!p)throw Error('Room expired. Create or join a room.');
if(r.solo&&r.phase==='playing'&&r.players[r.turn]?.bot&&Date.now()>=(r.botAt||0)){
const backup=structuredClone(r);
try{computerMove(r);r.botAt=Date.now()+1100;r.last=Date.now();
const finished=r.phase==='finished';await db.saveRoom(r,finished?(r.players.find(x=>x.name===r.winner)?.profileId||'computer'):null);
}catch(e){rooms.set(code,backup);throw e;}
}
return respond(res,200,{state:snapshot(r,p)});
});
if(url.pathname==='/api/leave')return await withRoom(code,async()=>{
const r=rooms.get(code),p=r?.players.find(x=>x.id===b.id);
if(!p)throw Error('Room expired. Create or join a room.');
const backup=structuredClone(r),index=r.players.indexOf(p),oldTurn=r.turn;
try{
if(r.solo){await db.deleteRoom(code);rooms.delete(code);return respond(res,200,{left:true});}
r.players.splice(index,1);
if(!r.players.length){await db.deleteRoom(code);rooms.delete(code);return respond(res,200,{left:true});}
if(r.host===p.id)r.host=r.players[0].id;
if(r.mode==='blackjack'&&['betting','blackjack'].includes(r.phase)){
const profiles=await db.getProfiles(r.players.map(x=>x.profileId));
for(const x of r.players){const pr=profiles.find(v=>v.id===x.profileId);if(pr){x.tokens=pr.tokens;x.stats=pr.stats;x.nextClaimAt=pr.nextClaimAt;}x.bet=0;x.bjHand=[];x.bjResult=null;x.bjNote='';x.bjStatus='waiting';}
r.phase='lobby';r.turn=-1;r.dealer=[];r.bjDeck=[];r.winner=null;r.log=p.name+' left. Round cancelled and bets returned.';
}else if(r.mode!=='blackjack'&&r.phase==='playing'){
if(r.players.length<2){r.phase='lobby';r.turn=0;r.discard=[];r.deck=[];r.winner=null;for(const x of r.players)x.hand=[];r.log=p.name+' left. Waiting for players.';}
else{if(index===oldTurn)r.turn=r.dir===1?index%r.players.length:(index-1+r.players.length)%r.players.length;else r.turn=oldTurn-(index<oldTurn?1:0);r.log=p.name+' left the table.';}
}else{r.log=p.name+' left the table.';}
r.last=Date.now();await db.saveRoom(r);
}catch(e){rooms.set(code,backup);throw e;}
return respond(res,200,{left:true});
});
if(url.pathname==='/api/action')return await withRoom(code,async()=>{const r=rooms.get(code),p=r?.players.find(x=>x.id===b.id);if(!p)throw Error('Room expired. Create or join a room.');const backup=structuredClone(r);try{if(r.mode==='blackjack'){if(b.action==='start'){const ids=r.players.map(x=>x.profileId);if([...rooms.values()].some(other=>other.code!==r.code&&other.mode==='blackjack'&&['betting','blackjack'].includes(other.phase)&&other.players.some(x=>ids.includes(x.profileId))))throw Error('A player is already in another Blackjack round.');const profiles=await db.getProfiles(ids);for(const x of r.players){const pr=profiles.find(v=>v.id===x.profileId);if(pr){x.tokens=pr.tokens;x.stats=pr.stats;}}}blackjackAction(r,p,b);}else {action(r,p,b);if(r.solo)r.botAt=Date.now()+1100;}r.last=Date.now();const finished=r.phase==='finished'&&backup.phase!=='finished';const winner=finished&&r.mode!=='blackjack'?p.profileId:null;await db.saveRoom(r,winner,finished&&r.mode==='blackjack');}catch(e){rooms.set(code,backup);throw e;}return respond(res,200,{state:snapshot(r,p)});});
return respond(res,404,{error:'Not found.'});
}catch(e){return respond(res,400,{error:safe.has(e.message)?e.message:'Could not save or load the game. Please try again.'});}});
(async()=>{await db.init();for(const r of await db.loadRooms())rooms.set(r.code,r);const port=process.env.PORT||3000;server.listen(port,'0.0.0.0',()=>console.log('Prism Table is running on port '+port));})().catch(e=>{console.error('Database setup failed:',String(e.code||e.name).replace(/[^A-Za-z0-9_]/g,'').slice(0,40));process.exitCode=1;});

