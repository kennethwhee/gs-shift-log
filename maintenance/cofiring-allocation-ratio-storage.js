(function(root){
  'use strict';
  // COFIRING_ALLOCATION_RATIO_V1: unit-1 organic/manure shares saved on the server
  // per date. A date without its own value inherits the latest earlier saved
  // date; before any saved date the split stays 50:50.
  const API='/api/cofiring-allocation-ratios';
  const DEFAULTS=Object.freeze({organic:50,manure:50});
  function validDate(value){
    if(typeof value!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(value)||value<'2021-01-01')return false;
    const date=new Date(value+'T00:00:00Z');return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===value;
  }
  function validShare(value){return typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=100&&Math.abs(Math.round(value*100)-value*100)<1e-6;}
  function blank(targetDate=''){
    // error: the day's share could not be read; saveError: the last save failed.
    return {targetDate,loaded:false,loading:false,saving:false,error:'',saveError:'',source:'default',effectiveDate:null,
      organic:DEFAULTS.organic,manure:DEFAULTS.manure,updatedByName:'',updatedAt:''};
  }
  // A response must answer the selected day with a share in force on that day.
  function parse(payload,targetDate){
    if(!payload||payload.targetDate!==targetDate||!validShare(payload.organic)||!validShare(payload.manure))return null;
    if(payload.source==='default'){
      if(payload.effectiveDate!==null||payload.organic!==DEFAULTS.organic||payload.manure!==DEFAULTS.manure)return null;
    }else if(payload.source!=='saved'||!validDate(payload.effectiveDate)||payload.effectiveDate>targetDate)return null;
    return {source:payload.source,effectiveDate:payload.effectiveDate,organic:payload.organic,manure:payload.manure,
      updatedByName:String(payload.updatedByName||''),updatedAt:String(payload.updatedAt||'')};
  }
  function create(options={}){
    let current=blank(),pending=null,identity='',generation=0,disposed=false;
    const emit=()=>{if(!disposed&&typeof options.onChange==='function')options.onChange();};
    function headers(){try{return options.getHeaders?options.getHeaders():{};}catch(_){return {};}}
    function credential(){const h=headers();return String(h.Authorization||h.authorization||'').trim();}
    function authenticated(){const key=credential();if(key!==identity){identity=key;generation++;}return /^Bearer\s+\S+/i.test(identity);}
    function canEdit(){return authenticated()&&(typeof options.canEdit==='function'?options.canEdit():true);}
    function state(){return {...current,authenticated:authenticated(),canEdit:canEdit()};}
    function requestId(){
      if(root.crypto?.randomUUID)return root.crypto.randomUUID();
      if(root.crypto?.getRandomValues){const a=new Uint8Array(16);root.crypto.getRandomValues(a);return [...a].map(b=>b.toString(16).padStart(2,'0')).join('');}
      throw new Error('저장 요청 ID를 만들 수 없습니다.');
    }
    async function request(url,init){
      const response=await (options.fetch||root.fetch)(url,{...init,credentials:'same-origin',cache:'no-store'});
      let payload;try{payload=await response.json();}catch(_){throw new Error('서버 응답을 확인하지 못했습니다.');}
      if(!response.ok||payload?.ok!==true)throw new Error(payload?.message||'배분비 요청을 처리하지 못했습니다.');
      return payload;
    }
    function select(targetDate){
      const next=validDate(targetDate)?targetDate:'';
      if(next===current.targetDate&&(current.loaded||current.loading))return;
      generation++;pending=null;current=blank(next);emit();
    }
    async function load({force=false}={}){
      const date=current.targetDate;
      if(!date){emit();return false;}
      if(!authenticated()){current.loaded=true;current.error='';emit();return true;}
      if(pending)return pending;
      if(current.loaded&&!force){emit();return true;}
      const epoch=generation,key=identity;current.loading=true;current.error='';emit();
      pending=(async()=>{
        try{
          const payload=await request(API+'?targetDate='+encodeURIComponent(date),{method:'GET',headers:{...headers(),Accept:'application/json'}});
          if(disposed||epoch!==generation||key!==credential()||date!==current.targetDate)return false;
          const next=parse(payload,date);if(!next)throw new Error('서버 배분비가 선택한 날짜와 맞지 않습니다.');
          Object.assign(current,next,{loaded:true,loading:false,error:'',saveError:''});emit();return true;
        }catch(error){
          if(disposed||epoch!==generation||date!==current.targetDate)return false;
          Object.assign(current,{loaded:false,loading:false,error:error?.message||'배분비를 불러오지 못했습니다.'});emit();return false;
        }finally{if(epoch===generation)pending=null;}
      })();
      return pending;
    }
    async function save(values){
      const date=current.targetDate,organic=values?.organic,manure=values?.manure;
      if(!date||!canEdit()||!validShare(organic)||!validShare(manure)||current.saving||current.loading)return false;
      const epoch=generation,key=identity;current.saving=true;current.saveError='';emit();
      try{
        const payload=await request(API,{method:'POST',headers:{...headers(),Accept:'application/json','Content-Type':'application/json','X-ShiftLog-Client':'desktop'},
          body:JSON.stringify({effectiveDate:date,organic,manure,requestId:requestId()})});
        if(disposed||epoch!==generation||key!==credential()||date!==current.targetDate)return false;
        const entry=payload.entry;
        if(!entry||entry.effectiveDate!==date||entry.organic!==organic||entry.manure!==manure)throw new Error('배분비 저장 결과를 확인하지 못했습니다.');
        Object.assign(current,{source:'saved',effectiveDate:date,organic,manure,updatedByName:String(entry.updatedByName||''),
          updatedAt:String(entry.updatedAt||''),loaded:true,saving:false,error:'',saveError:''});emit();return true;
      }catch(error){
        if(disposed||epoch!==generation||date!==current.targetDate)return false;
        Object.assign(current,{saving:false,saveError:error?.message||'배분비를 저장하지 못했습니다.'});emit();return false;
      }
    }
    function dispose(){disposed=true;generation++;pending=null;}
    return {state,select,load,save,dispose};
  }
  root.CofiringAllocationRatioStorage={create,validShare,validDate,defaults:DEFAULTS};
  if(typeof module==='object'&&module.exports)module.exports=root.CofiringAllocationRatioStorage;
})(typeof globalThis==='object'?globalThis:this);
