'use strict';
const fs=require('node:fs'),path=require('node:path');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const own=n=>path.join(__dirname,n);
const types={string:x=>typeof x==='string',number:Number.isFinite,array:Array.isArray,object:x=>x!==null&&typeof x==='object'&&!Array.isArray(x)};
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
// 동봉 스키마의 키워드만 지원. 일반용 JSON Schema 엔진이 아님.
function shape(s,x,p,errs){const e=m=>errs.push('schema '+p+': '+m);
 if('const' in s&&!eq(s.const,x))e('const'); if(s.enum&&!s.enum.includes(x))e('enum');
 if(s.type&&!types[s.type](x)){e('expected '+s.type);return;}
 if(s.type==='string'){if(s.minLength&&x.trim().length<s.minLength)e('empty');if(s.pattern&&!new RegExp(s.pattern).test(x))e('pattern');}
 if(s.type==='number'&&(x<s.minimum||x>s.maximum))e('range');
 if(s.type==='array'){if(x.length<(s.minItems||0))e('minItems');if(s.uniqueItems&&new Set(x.map(y=>JSON.stringify(y))).size!==x.length)e('uniqueItems');x.forEach((v,i)=>shape(s.items,v,p+'['+i+']',errs));}
 if(s.type==='object'){for(const k of s.required)if(!Object.hasOwn(x,k))e('missing '+k);for(const [k,v] of Object.entries(x)){if(Object.hasOwn(s.properties,k))shape(s.properties[k],v,p+'.'+k,errs);else if(s.additionalProperties===false)e('unexpected '+k);}}}
function validate(b,d){const E=[];shape(read(own('brief.schema.json')),b,'brief',E);shape(read(own('episode.schema.json')),d,'episode',E);if(E.length)return E;
 const ck=(ok,code,msg)=>{if(!ok)E.push(code+': '+msg);};const idx=(xs,k,scope)=>{let a=new Map();for(const v of xs){ck(!a.has(v[k]),'DUP',scope+' '+v[k]);a.set(v[k],v);}return a;};
 ck(b.seriesId===d.seriesId,'SERIES','brief mismatch');const refs=idx(d.refs,'id','refs'),actors=idx(d.cast,'id','cast'),shots=idx(d.shots,'id','shots'),events=idx(d.causality,'id','events');const kind=(x,k)=>refs.get(x)?.kind===k;
 const states=new Map();for(const x of d.initial){ck(kind(x.ref,'prop')&&!states.has(x.ref),'INITIAL',x.ref);states.set(x.ref,x.state);} const seen=new Set(), used=new Set();ck(kind(d.resource,'prop'),'RESOURCE',d.resource);
 for(const a of d.cast){ck(kind(a.ref,'cast'),'CAST_REF',a.id);ck(!used.has(a.ref),'CAST_SHARED',a.ref);used.add(a.ref);}
 let t=0; for(const s of d.shots){const fail=(ok,k,why='')=>ck(ok,k,s.id+' '+why); fail(Math.abs(t-s.start)<1e-6&&s.end>s.start,'TIMELINE');t=s.end;fail(kind(s.place,'set'),'PLACE');seen.add(s.place);const visible=new Set([s.place,...s.props]);for(const a of s.cast){fail(actors.has(a),'ACTOR',a);if(actors.has(a)){visible.add(actors.get(a).ref);seen.add(actors.get(a).ref);}}for(const p of s.props){fail(kind(p,'prop')&&states.has(p),'PROP',p);seen.add(p);}
 let last=s.start;for(const l of s.dialogue){fail(s.cast.includes(l.who),'SPEAKER',l.who);fail(l.start>=last&&l.end<=s.end&&l.end>l.start,'LINE_TIME');fail(l.line.replace(/[^가-힣a-zA-Z0-9]/g,'').length<=8*(l.end-l.start)+1,'PACE',l.line);last=l.end;}
 for(const q of s.sounds){fail(q.at>=s.start&&q.at<s.end,'CUE_TIME');fail(visible.has(q.source),'CUE_SOURCE',q.source);}for(const c of s.changes){fail(s.props.includes(c.ref)&&states.get(c.ref)===c.from&&c.from!==c.to,'CONTINUITY',c.ref);states.set(c.ref,c.to);} }
 ck(Math.abs(t-d.duration)<1e-6,'DURATION','shots vs runtime');for(const r of d.refs)ck(seen.has(r.id),'UNUSED_REF',r.id);ck(d.shots.some(s=>s.dialogue.length),'NO_LINES','no dialogue');
 const roles=idx(d.causality,'role','role');for(const r of ['plant','violation','proof','choice','consequence'])ck(roles.has(r),'ROLE',r);
 const order=new Map(d.shots.map((s,i)=>[s.id,i]));for(const v of events.values()){let s=shots.get(v.shot);ck(s&&s.cast.includes(v.actor)&&s.props.includes(v.resource),'EVENT_REFS',v.id);ck(v.resource===d.resource,'SAME_RESOURCE',v.id);for(const dep of v.uses){const prev=events.get(dep);ck(prev&&order.get(prev.shot)<order.get(v.shot),'CAUSE_ORDER',v.id+' <- '+dep);}}
 const link=(a,b)=>{const x=roles.get(a),y=roles.get(b);if(x&&y)ck(y.uses.includes(x.id),'CAUSE_LINK',a+' -> '+b);};link('plant','proof');link('violation','proof');link('proof','choice');link('choice','consequence');
 const V=roles.get('violation'),F=roles.get('proof'),C=roles.get('choice'),K=roles.get('consequence');if(V&&C&&F)ck(V.actor!==C.actor&&C.actor===F.actor,'AGENCY','proof and choice belong to affected party');if(K&&V)for(const v of [K,V])ck(shots.get(v.shot)?.changes.some(c=>c.ref===d.resource),'RESOURCE_CHANGE',v.id);
 for(const p of d.payoffs){const a=events.get(p.plant),z=events.get(p.proof);ck(a?.role==='plant'&&z?.role==='proof'&&z.uses.includes(p.plant)&&order.get(a.shot)<order.get(z.shot),'PAYOFF_LINK',p.ref);ck(kind(p.ref,'prop')&&shots.get(a?.shot)?.props.includes(p.ref)&&shots.get(z?.shot)?.props.includes(p.ref),'PAYOFF_PROP',p.ref);}
 const next=d.ledger.next;idx(next,'id','next');ck(next.every(n=>n.id!==d.episodeId)&&new Set(next.map(n=>n.situation.trim())).size===next.length&&new Set(next.map(n=>n.mechanism.trim())).size===next.length,'NEXT_REPEAT','IDs/situations/mechanisms');return E;}
module.exports={validate};if(require.main===module){try{const e=validate(read(process.argv[2]||own('brief.example.json')),read(process.argv[3]||own('episode.example.json')));if(e.length){console.error(e.join('\n'));process.exitCode=1;}else console.log('PASS: schema + timeline + reference + continuity + causality + audio policy + series');}catch(e){console.error('INPUT: '+e.message);process.exitCode=2;}}
