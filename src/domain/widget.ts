import { escapeHtml } from "./formatter";

/**
 * Generates a self-contained Telegram Bot API 10.4 HTML Widget (< 4 KB compressed)
 * for picking a birthday using native <button> controls (Telegram Widgets strip
 * <input>, <select>, and <textarea> and have no keyboard).
 */
export function buildBirthdayWidgetHtml(firstName: string): string {
  const safeName = escapeHtml(firstName.trim() || "друг");
  return `<!doctype html><meta charset=utf-8><style>
*{box-sizing:border-box}
body{margin:0;padding:12px;font-family:system-ui,sans-serif;color:var(--tg-theme-text-color);background:var(--tg-theme-bg-color)}
.h{font-size:1.08em;font-weight:700;margin:0 0 2px}
.s{font-size:.86em;color:var(--tg-theme-hint-color);margin:0 0 10px}
.p{background:var(--tg-theme-secondary-bg-color);border-radius:12px;padding:10px;text-align:center;font-size:1.15em;font-weight:700;margin-bottom:10px;color:var(--tg-theme-accent-text-color,var(--tg-theme-text-color))}
.r{display:flex;align-items:center;gap:6px;margin-bottom:8px}
.l{width:54px;font-size:.84em;color:var(--tg-theme-hint-color);flex-shrink:0}
.v{flex:1;text-align:center;font-weight:600;font-size:.98em}
button{border:0;border-radius:9px;padding:7px 10px;font:inherit;font-weight:600;cursor:pointer;background:var(--tg-theme-secondary-bg-color);color:var(--tg-theme-text-color)}
.sm{padding:6px 8px;font-size:.84em;min-width:34px}
.go{width:100%;padding:10px;margin-top:4px;border-radius:11px;background:var(--tg-theme-button-color);color:var(--tg-theme-button-text-color);font-size:.98em}
.st{margin-top:8px;font-size:.86em;text-align:center;min-height:1.2em;color:var(--tg-theme-hint-color)}
.ok{color:var(--tg-theme-accent-text-color,var(--tg-theme-text-color));font-weight:600}
</style>
<div class=h>🎂 Дата рождения</div>
<div class=s>Привет, ${safeName}! Выбери свою дату:</div>
<div class=p id=pv></div>
<div class=r><span class=l>День</span><button class=sm id=dm5>-5</button><button class=sm id=dm1>-</button><span class=v id=dv></span><button class=sm id=dp1>+</button><button class=sm id=dp5>+5</button></div>
<div class=r><span class=l>Месяц</span><button class=sm id=mm>◀</button><span class=v id=mv></span><button class=sm id=mp>▶</button></div>
<div class=r><span class=l>Год</span><button class=sm id=ym5>-5</button><button class=sm id=ym1>-</button><span class=v id=yv></span><button class=sm id=yp1>+</button><button class=sm id=yp5>+5</button></div>
<div class=r><button class=sm id=ny style="width:100%">Без года (скрыть возраст)</button></div>
<button class=go id=sv>Сохранить дату</button>
<div class=st id=st></div>
<script>
const W=window.TelegramWidget;
const M=['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
const MG=['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];
let d=15,m=4,y=2005,hy=true,busy=false;
const dim=(mo,yr)=>mo===2?((yr%4===0&&yr%100!==0)||yr%400===0?29:28):([4,6,9,11].includes(mo)?30:31);
const pad=n=>String(n).padStart(2,'0');
const hap=()=>{try{W&&W.HapticFeedback&&W.HapticFeedback.selectionChanged()}catch(e){}};
const $=id=>document.getElementById(id);
function sync(){
  const mx=dim(m,hy?y:2024);if(d>mx)d=mx;if(d<1)d=1;
  $('dv').textContent=pad(d);
  $('mv').textContent=M[m-1];
  $('yv').textContent=hy?String(y):'—';
  $('pv').textContent=hy?(d+' '+MG[m-1]+' '+y):(d+' '+MG[m-1]);
  $('ny').textContent=hy?'Скрыть год рождения':'Указать год рождения';
}
function loadState(){
  try{
    const s=W&&W.chatData?JSON.parse(W.chatData):null;
    if(s&&s.saved){
      const p=s.saved.split('.');
      if(p.length>=2){d=+p[0]||d;m=+p[1]||m;hy=p.length===3;if(hy)y=+p[2]||y;}
      $('st').textContent='✅ Сохранено: '+s.saved+' 💛';
      $('st').className='st ok';
    }
  }catch(e){}
  sync();
}
const addD=k=>{const mx=dim(m,hy?y:2024);d=((d-1+k)%mx+mx)%mx+1;hap();sync();};
const addM=k=>{m=((m-1+k)%12+12)%12+1;hap();sync();};
const addY=k=>{hy=true;y=Math.min(2020,Math.max(1950,y+k));hap();sync();};
$('dm5').onclick=()=>addD(-5);$('dm1').onclick=()=>addD(-1);
$('dp1').onclick=()=>addD(1);$('dp5').onclick=()=>addD(5);
$('mm').onclick=()=>addM(-1);$('mp').onclick=()=>addM(1);
$('ym5').onclick=()=>addY(-5);$('ym1').onclick=()=>addY(-1);
$('yp1').onclick=()=>addY(1);$('yp5').onclick=()=>addY(5);
$('ny').onclick=()=>{hy=!hy;hap();sync();};
$('sv').onclick=()=>{
  if(busy)return;
  const val=hy?(pad(d)+'.'+pad(m)+'.'+y):(pad(d)+'.'+pad(m));
  busy=true;$('sv').disabled=true;$('st').className='st';$('st').textContent='Сохраняю…';
  W.request('bday:'+val).then(a=>{
    busy=false;$('sv').disabled=false;
    let r=null;try{r=JSON.parse(a.result||'{}')}catch(e){}
    if(r&&r.ok){
      $('st').className='st ok';$('st').textContent='✅ Сохранено: '+r.date+' 💛';
      try{W.HapticFeedback&&W.HapticFeedback.notificationOccurred('success')}catch(e){}
    }else{
      $('st').textContent=(r&&r.error)||'Ошибка сохранения';
    }
  },e=>{
    busy=false;$('sv').disabled=false;$('st').textContent='Ошибка: '+(e&&e.code||'FAILED');
  });
};
if(W&&W.onEvent)W.onEvent('chatDataChanged',loadState);
loadState();
if(W&&W.ready)W.ready();
</script>`;
}
