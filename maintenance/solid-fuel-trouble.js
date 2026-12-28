"use strict";
/* SOLID-FUEL-TROUBLE-V3.1.3 · simple time entry + current Silo choices + legacy route preservation */
/* SOLID_FUEL_RECEIPT_LINK_V1 */
(function(){
  const API="/api/solid-fuel-trouble",AUTH="gsShiftLog.currentUser";
  // GS_EFFICIENCY_MOBILE_MENU_V1: screen width does not remove authenticated server permissions.
  const SILO_OPTIONS=[["","선택 안 함"],["#A","Storage #A"],["#B","Storage #B"],["Day","Day Silo"]];
  const state={troubles:[],unloads:[],issues:[],companies:[],filterCompanies:[],companyDirectory:[],user:null,permissions:{canCreate:false,canEdit:false,canDelete:false,canUploadPhoto:false,canManageUnloading:false,canManageCompanies:false},loading:false,saving:false,mode:"month",tab:"unload",photoScale:1};
  /* SOLID_FUEL_LIST_RANGE_V1 (2026-12-25)
     위 조회 조건(월 · 기간 · 전체)은 통계와 [전체] 목록에 쓴다. 아래 날짜 단추가 그 밖의 날을 볼 때는
     그 날이 든 달을 따로 불러온다. (예전에는 1일에 [<]를 누르면 지난달 기록이 있어도 0건으로 보였다.) */
  const listRange={from:"",to:"",filters:{},months:new Map(),generation:0};
  const contactsState={rows:[],companies:[],loading:false,saving:false,loaded:false,failed:false,canManage:false,editingId:"",version:0,conflict:false,opener:null};
  const $=id=>document.getElementById(id);
  const e={
    refresh:$("refreshBtn"),contactManage:$("contactManageBtn"),createRecord:$("createRecordBtn"),companyManage:$("companyManageBtn"),
    mode:$("queryMode"),form:$("filterForm"),monthBox:$("monthFilterBox"),rangeBox:$("rangeFilterBox"),month:$("filterMonth"),from:$("filterFrom"),to:$("filterTo"),company:$("filterCompany"),vehicle:$("filterVehicle"),search:$("filterSearch"),sort:$("filterSort"),reset:$("resetBtn"),
    troubleKpi:$("troubleKpi"),unloadKpi:$("unloadKpi"),averageKpi:$("averageKpi"),averageUnit:$("averageKpiUnit"),abnormalKpi:$("abnormalKpi"),maxKpi:$("maxKpi"),maxUnit:$("maxKpiUnit"),
    companyStats:$("companyStats"),siloStats:$("siloStats"),analyticsStatus:$("analyticsStatus"),
    tabs:document.querySelector(".tabs"),troublePanel:$("troublePanel"),unloadPanel:$("unloadPanel"),troubleTabCount:$("troubleTabCount"),unloadTabCount:$("unloadTabCount"),
    status:$("statusText"),unloadStatus:$("unloadStatusText"),troubleBody:$("troubleBody"),unloadBody:$("unloadBody"),
    rTrouble:$("recordTrouble"),rModal:$("recordModal"),rClose:$("recordClose"),rCancel:$("recordCancel"),rForm:$("recordForm"),rDate:$("recordDate"),rFuelType:$("recordFuelType"),rReceiptTons:$("recordReceiptTons"),rCompany:$("recordCompany"),rVehicle:$("recordVehicle"),rArrival:$("recordArrival"),rDeparture:$("recordDeparture"),rDuration:$("recordDurationPreview"),rSilo:$("recordSilo"),rNote:$("recordNote"),rTroubleFields:$("recordTroubleFields"),rEquipment:$("recordEquipment"),rFiles:$("recordFiles"),rFilesClear:$("recordFilesClear"),rStatus:$("recordEditorStatus"),rSave:$("recordSave"),rSaveNext:$("recordSaveNext"),rDateHint:$("recordDateHint"),uDateHint:$("unloadDateHint"),
    tModal:$("troubleModal"),tTitle:$("troubleEditorTitle"),tClose:$("troubleClose"),tCancel:$("troubleCancel"),tForm:$("troubleForm"),tId:$("troubleId"),tVersion:$("troubleVersion"),tDate:$("troubleDate"),tCompany:$("troubleCompany"),tVehicle:$("troubleVehicle"),tEquipment:$("troubleEquipment"),tNote:$("troubleNote"),tFiles:$("troubleFiles"),existing:$("existingPhotos"),tStatus:$("troubleEditorStatus"),tSave:$("troubleSave"),
    uModal:$("unloadModal"),uTitle:$("unloadEditorTitle"),uClose:$("unloadClose"),uCancel:$("unloadCancel"),uForm:$("unloadForm"),uId:$("unloadId"),uVersion:$("unloadVersion"),uDate:$("unloadDate"),uFuelType:$("unloadFuelType"),uReceiptTons:$("unloadReceiptTons"),uArrival:$("unloadArrival"),uDeparture:$("unloadDeparture"),uDuration:$("unloadDurationPreview"),uCompany:$("unloadCompany"),uVehicle:$("unloadVehicle"),uSilo:$("unloadSilo"),uNote:$("unloadNote"),uStatus:$("unloadEditorStatus"),uSave:$("unloadSave"),
    companyModal:$("companyModal"),companyClose:$("companyClose"),companyCancel:$("companyCancel"),companyAddForm:$("companyAddForm"),companyNameInput:$("companyNameInput"),companyAddButton:$("companyAddButton"),companyManagerList:$("companyManagerList"),companyManagerStatus:$("companyManagerStatus"),
    cModal:$("contactModal"),cClose:$("contactClose"),cDone:$("contactDone"),cRefresh:$("contactRefresh"),cSearch:$("contactSearch"),cNew:$("contactNew"),cCount:$("contactCount"),cStatus:$("contactStatus"),cList:$("contactList"),cForm:$("contactForm"),cEditorTitle:$("contactEditorTitle"),cCompany:$("contactCompany"),cCompanyList:$("contactCompanyOptions"),cDriver:$("contactDriver"),cPhone:$("contactPhone"),cFormStatus:$("contactFormStatus"),cSave:$("contactSave"),cCancel:$("contactCancel"),
    photoModal:$("photoModal"),photo:$("photoImage"),photoClose:$("photoClose"),photoStage:$("photoStage"),zoomOut:$("zoomOut"),zoomIn:$("zoomIn"),zoomFit:$("zoomFit"),zoomRange:$("zoomRange"),zoomText:$("zoomText")
  };
  function current(){try{return JSON.parse(localStorage.getItem(AUTH)||"null")}catch{return null}}
  function token(){const u=current();return String(u?.sessionToken||u?.session_token||u?.accessToken||u?.access_token||u?.token||u?.session?.token||"").trim()}
  function headers(extra={}){const t=token();return {Accept:"application/json",...(t?{Authorization:`Bearer ${t}`}:{ }),...extra}}
  async function readResponse(r){const txt=await r.text();let o={};if(txt.trim()){try{o=JSON.parse(txt)}catch{throw new Error(`서버 응답 형식 오류 (HTTP ${r.status})`)}}if(!r.ok||o.ok===false){const x=new Error(o.message||`요청 실패 (HTTP ${r.status})`);x.status=r.status;throw x}return o}
  async function api(url,opt={}){return readResponse(await fetch(url,{cache:"no-store",...opt}))}
  function esc(v){return String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#039;")}
  function today(){const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`}
  function currentMonth(){return today().slice(0,7)}
  function monthBounds(month){if(!/^\d{4}-\d{2}$/.test(month))return {from:"",to:""};const [y,m]=month.split("-").map(Number),last=new Date(y,m,0).getDate();return {from:`${month}-01`,to:`${month}-${String(last).padStart(2,"0")}`}}
  function durationText(mins){if(mins===null||mins===undefined||mins==="")return "-";const n=Number(mins);if(!Number.isFinite(n))return "-";const h=Math.floor(n/60),m=n%60;return h?`${h}시간 ${m?`${m}분`:""}`.trim():`${m}분`}
  function durationShort(mins){if(mins===null||mins===undefined||mins==="")return "-";const n=Number(mins);if(!Number.isFinite(n))return "-";return `${Math.floor(n/60)}:${String(n%60).padStart(2,"0")}`}
  function normalizeTimeValue(value){
    const raw=String(value??"").trim();
    if(!raw)return {valid:true,value:""};
    let hour="",minute="";
    if(/^\d{3,4}$/.test(raw)){
      const digits=raw.padStart(4,"0");
      hour=digits.slice(0,2);minute=digits.slice(2)
    }else{
      const parts=raw.match(/^(\d{1,2}):(\d{2})$/);
      if(!parts)return {valid:false,value:""};
      hour=parts[1].padStart(2,"0");minute=parts[2]
    }
    const h=Number(hour),m=Number(minute);
    if(h<0||h>23||m<0||m>59)return {valid:false,value:""};
    return {valid:true,value:`${hour}:${minute}`}
  }
  function durationBetween(a,b){
    const start=normalizeTimeValue(a),end=normalizeTimeValue(b);
    if(!start.valid||!end.valid||!start.value||!end.value)return null;
    const [ah,am]=start.value.split(":").map(Number),[bh,bm]=end.value.split(":").map(Number);
    return ((bh*60+bm)-(ah*60+am)+1440)%1440
  }
  function durationValue(x){if(x?.durationKnown===false||x?.durationMinutes===null||x?.durationMinutes===undefined||x?.durationMinutes==="")return null;const n=Number(x.durationMinutes);return Number.isFinite(n)?n:null}
  function abnormal(x){return Boolean(x?.abnormal)||/Trouble|막힘|문제발생|문제 발생|불량|덩어리/i.test(String(x?.note||""))}
  function troubleById(id){return state.troubles.find(x=>x.id===id)||state.issues.find(x=>x.sourceEntity==="trouble"&&x.id===id)?.sourceRecord||null}
  function unloadById(id){return state.unloads.find(x=>x.id===id)||extraUnloads().find(x=>x.id===id)||state.issues.find(x=>x.sourceEntity==="unloading"&&x.id===id)?.sourceRecord||null}
  async function readTroubleById(id){
    if(!id)return null;
    const known=troubleById(id);
    if(known)return known;
    const response=await api(`${API}?recordId=${encodeURIComponent(id)}`,{headers:headers()});
    return response.item||null
  }
  // SOLID_FUEL_RECEIPT_LINK_V1
  function fuelTypeLabel(value){return value==="organic"?"유기성":value==="manure"?"축분":"-"}
  function receiptTonsValue(value){const raw=String(value??"").trim();if(!raw)return {valid:true,value:null};if(!/^\d+(?:\.\d{1,6})?$/.test(raw))return {valid:false,value:null};const n=Number(raw);return Number.isFinite(n)&&n>0&&n<=1000000?{valid:true,value:n}:{valid:false,value:null}}
  function validateReceiptPair(fuelElement,tonsElement,status,{required=false}={}){
    const fuel=String(fuelElement?.value||"").trim(),tons=receiptTonsValue(tonsElement?.value);
    if(!tons.valid){setEditorStatus(status,"입고량은 0보다 큰 숫자로 입력해 주세요.");tonsElement?.focus();return null}
    if(required&&(!fuel||tons.value===null)){setEditorStatus(status,"연료 구분과 입고량을 입력해 주세요.");(!fuel?fuelElement:tonsElement)?.focus();return null}
    if((fuel&&tons.value===null)||(!fuel&&tons.value!==null)){setEditorStatus(status,"연료 구분과 입고량은 함께 입력해 주세요.");(!fuel?fuelElement:tonsElement)?.focus();return null}
    if(fuel&&!['organic','manure'].includes(fuel)){setEditorStatus(status,"연료 구분을 확인해 주세요.");fuelElement?.focus();return null}
    return {fuelType:fuel,receiptTons:tons.value}
  }
  function notifyReceiptChanged(date){
    const value=String(date||"").trim();if(!/^20\d\d-\d\d-\d\d$/.test(value))return;
    try{if(window.parent&&window.parent!==window)window.parent.postMessage({type:"solid-fuel:receipt-changed",date:value},location.origin)}catch(_){}
    try{if(window.opener&&!window.opener.closed)window.opener.postMessage({type:"solid-fuel:receipt-changed",date:value},location.origin)}catch(_){}
  }
  function setText(el,v){if(el)el.textContent=String(v??"")}
  function tonsText(value){return `${Number(value).toLocaleString("ko-KR",{maximumFractionDigits:6})} t`}
  /* SOLID_FUEL_MISSING_DEPARTURE_V1 (2026-12-25)
     마감(혼소율 계산 · 회의자료)은 출고 시각이 있는 차만 입고량에 넣는다. 출고 시각 없이 저장하려 하면 먼저 묻는다. */
  function missingDeparture(x){return Boolean(x?.fuelType)&&x?.receiptTons!=null&&!String(x?.departureTime||"").trim()}
  function confirmMissingDeparture(record,input,status){
    if(!missingDeparture(record))return true;
    if(confirm(`출고 시각이 비어 있습니다.\n이대로 저장하면 이 차(${fuelTypeLabel(record.fuelType)} ${tonsText(record.receiptTons)})는 마감 입고량에서 빠집니다.\n\n출고 시각 없이 저장할까요?`))return true;
    setEditorStatus(status,"출고 시각을 입력한 뒤 저장해 주세요.");
    input?.focus();
    return false
  }
  /* SOLID_FUEL_TONS_CHECK_V1 (2026-12-25)
     소수점을 빠뜨리거나 숫자를 하나 더 누른 입고량을 저장하기 전에 묻는다(막지는 않는다).
     실제 기록(2026-09-20 ~ 12-24): 유기성 418대 18.80 ~ 32.69 t, 축분 2대 10.31 · 17.92 t */
  const USUAL_TONS={
    organic:{min:15,max:35,note:"유기성은 보통 차 한 대에 20~33 t입니다."},
    manure:{min:5,max:35,note:"축분은 지금까지 차 한 대에 10~18 t이었습니다."}
  };
  function confirmUnusualTons(record,input,status){
    const usual=USUAL_TONS[record?.fuelType],tons=Number(record?.receiptTons);
    if(!usual||record.receiptTons==null||!Number.isFinite(tons)||(tons>=usual.min&&tons<=usual.max))return true;
    if(confirm(`입고량이 ${tonsText(tons)}로 적혀 있습니다.\n${usual.note}\n\n이대로 저장할까요?`))return true;
    setEditorStatus(status,"입고량을 확인한 뒤 저장해 주세요.");
    input?.focus();input?.select?.();
    return false
  }
  // 일자가 빈 기록은 월별 목록에도 마감 입고량에도 나오지 않는다.
  function requireRecordDate(input,status){
    if(input?.value)return true;
    setEditorStatus(status,"일자를 입력해 주세요. 일자가 없으면 목록과 마감 입고량에서 빠집니다.");
    input?.focus();
    return false
  }
  // 마감은 '일자 + 출고 시각'으로 세므로, 자정을 넘긴 차는 출고한 날로 적어야 맞는다.
  function markOvernight(hint,arrival,departure){
    const from=normalizeTimeValue(arrival?.value),to=normalizeTimeValue(departure?.value);
    hint?.classList.toggle("is-overnight",Boolean(from.valid&&to.valid&&from.value&&to.value&&to.value<from.value))
  }
  /* SOLID_FUEL_KEEP_DRAFT_V1 (2026-12-25)
     적던 내용이 있으면 닫기 전에 묻는다(창 밖 누름 · ESC · × · 취소 · 새로고침). 적은 것이 없으면 그냥 닫는다. */
  const drafts=new Map();
  function draftState(form){
    return JSON.stringify([...(form?.elements||[])].filter(x=>/^(?:INPUT|SELECT|TEXTAREA)$/.test(x.tagName)&&x.type!=="hidden"&&!x.readOnly)
      .map(x=>x.type==="checkbox"?x.checked:x.type==="file"?[...x.files].map(file=>`${file.name}:${file.size}`):String(x.value||"").trim()))
  }
  function rememberDraft(form){drafts.set(form,draftState(form))}
  function draftChanged(form){return drafts.has(form)&&drafts.get(form)!==draftState(form)}
  function mayClose(form){return !draftChanged(form)||confirm("적던 내용이 있습니다. 저장하지 않고 닫을까요?")}
  function setEditorStatus(el,msg,show=true){if(!el)return;delete el.dataset.timeError;el.classList?.remove("is-saved");el.textContent=msg||"";el.hidden=!show}
  function isAnonymous(){return !state.user}
  function hasPermission(name){return !isAnonymous()&&state.permissions?.[name]===true}
  function canCreateRecord(){return hasPermission("canCreate")}
  function canEditTrouble(){return hasPermission("canEdit")}
  function canEditUnloading(){return hasPermission("canEdit")&&hasPermission("canManageUnloading")}
  function canDeleteRecord(){return hasPermission("canDelete")}
  function canUploadPhoto(){return hasPermission("canUploadPhoto")}
  function canManageCompanies(){return hasPermission("canManageCompanies")}
  function normalizePermissions(value){
    const source=value&&typeof value==="object"?value:{};
    return {
      canCreate:source.canCreate===true,
      canEdit:source.canEdit===true,
      canDelete:source.canDelete===true,
      canUploadPhoto:source.canUploadPhoto===true,
      canManageUnloading:source.canManageUnloading===true,
      canManageCompanies:source.canManageCompanies===true
    }
  }
  function syncAccessMode(){
    const anonymous=isAnonymous();
    const rowActions=canEditTrouble()||canEditUnloading()||canDeleteRecord();
    const mutationAccess=canCreateRecord()||rowActions||canUploadPhoto()||canManageCompanies();
    const readOnly=anonymous||!mutationAccess;
    document.body.classList.toggle("solid-fuel-readonly",readOnly);
    document.body.classList.remove("solid-fuel-mobile-readonly");
    document.body.classList.toggle("solid-fuel-anonymous",anonymous);
    document.body.classList.toggle("solid-fuel-no-row-actions",!rowActions);
    e.createRecord.hidden=!canCreateRecord();
    e.companyManage.hidden=!canManageCompanies();
    e.contactManage.hidden=anonymous;
    if(anonymous){contactsState.rows=[];contactsState.loaded=false;contactsState.failed=false;contactsState.canManage=false;if(!e.cModal.hidden&&!contactsState.saving)closeContacts()}
    e.rSave.hidden=!canCreateRecord();
    if(e.rSaveNext)e.rSaveNext.hidden=!canCreateRecord();
    e.tSave.hidden=!canEditTrouble();
    e.uSave.hidden=!canEditUnloading();
    e.companyAddForm.hidden=!canManageCompanies();
    const recordPhotoField=e.rFiles?.closest("label");
    const troublePhotoField=e.tFiles?.closest("label");
    if(recordPhotoField)recordPhotoField.hidden=!canUploadPhoto();
    if(troublePhotoField)troublePhotoField.hidden=!canUploadPhoto();
    if(readOnly){
      [e.rModal,e.tModal,e.uModal,e.companyModal].forEach(modal=>{if(modal)modal.hidden=true});
      if(e.photoModal?.hidden&&e.cModal?.hidden)document.body.style.overflow=""
    }
  }
  function setBusy(){
    const b=state.loading||state.saving;
    if(e.refresh)e.refresh.disabled=b;
    if(e.contactManage)e.contactManage.disabled=state.saving;
    if(e.createRecord)e.createRecord.disabled=b||!canCreateRecord();
    if(e.companyManage)e.companyManage.disabled=b||!canManageCompanies();
    if(e.rSave)e.rSave.disabled=b||!canCreateRecord();
    if(e.rSaveNext)e.rSaveNext.disabled=b||!canCreateRecord();
    if(e.rFilesClear)e.rFilesClear.disabled=b||!canUploadPhoto();
    if(e.tSave)e.tSave.disabled=b||!canEditTrouble();
    if(e.uSave)e.uSave.disabled=b||!canEditUnloading();
    if(e.companyAddButton)e.companyAddButton.disabled=b||!canManageCompanies()
  }
  function option(select,value,label){
    const o=document.createElement("option");o.value=value;o.textContent=label??value;select.append(o);return o
  }
  function ensureOption(select,value){
    const v=String(value||"").trim();if(!select||!v)return;
    if(![...select.options].some(o=>o.value===v))option(select,v,v)
  }
  function populateSiloSelect(select,currentValue="",preserveLegacy=false){
    if(!select)return;
    const current=String(currentValue??"");
    select.replaceChildren();
    SILO_OPTIONS.forEach(([value,label])=>option(select,value,label));
    if(preserveLegacy&&current.trim()&&!SILO_OPTIONS.some(([value])=>value===current)){
      option(select,current,`기존 기록 · ${current}`)
    }
    select.value=[...select.options].some(item=>item.value===current)?current:""
  }
  function populateCompanySelect(select,items,emptyLabel,currentValue=""){
    if(!select)return;
    const before=currentValue||select.value||"";
    select.replaceChildren();
    option(select,"",emptyLabel);
    [...new Set((items||[]).map(v=>String(v||"").trim()).filter(Boolean))]
      .sort((a,b)=>a.localeCompare(b,"ko"))
      .forEach(v=>option(select,v,v));
    ensureOption(select,before);
    select.value=before
  }
  function companyLists(){
    const active=state.companyDirectory.filter(x=>x.isActive).map(x=>x.name);
    populateCompanySelect(e.company,state.filterCompanies.length?state.filterCompanies:state.companies,"전체");
    populateCompanySelect(e.rCompany,active,"선택 안 함");
    populateCompanySelect(e.tCompany,active,"선택 안 함",e.tCompany?.value||"");
    populateCompanySelect(e.uCompany,active,"선택 안 함",e.uCompany?.value||"")
  }

  /* SOLID-FUEL-TROUBLE-V3.1.3 · 숫자형 시간 입력 검증/정규화 */
  function clearTimeInvalid(input,status){
    input.classList.remove("is-invalid");
    input.removeAttribute("aria-invalid");
    if(status?.dataset.timeError==="true")setEditorStatus(status,"",false)
  }
  function normalizeTimeInput(input){
    const result=normalizeTimeValue(input.value);
    if(result.valid){input.value=result.value;input.classList.remove("is-invalid");input.removeAttribute("aria-invalid")}
    else{input.classList.add("is-invalid");input.setAttribute("aria-invalid","true")}
    return result
  }
  function validatedEditorTimes(arrival,departure,status){
    const fields=[[arrival,"입고","arrivalTime"],[departure,"출고","departureTime"]],values={};
    for(const [input,label,key] of fields){
      const result=normalizeTimeInput(input);
      if(!result.valid){
        setEditorStatus(status,`${label} 시간을 확인해 주세요. 예: 0847`);
        status.dataset.timeError="true";
        input.focus();input.select();
        return null
      }
      values[key]=result.value
    }
    return values
  }
  function bindSimpleTimeInput(input,status,updateDuration){
    input.addEventListener("input",()=>{clearTimeInvalid(input,status);updateDuration()});
    input.addEventListener("blur",()=>{normalizeTimeInput(input);updateDuration()})
  }

  function setMode(mode){state.mode=mode;document.querySelectorAll("[data-query-mode]").forEach(b=>b.classList.toggle("is-active",b.dataset.queryMode===mode));e.monthBox.hidden=mode!=="month";e.rangeBox.hidden=mode!=="range";if(mode==="range"&&!e.from.value&&!e.to.value){const b=monthBounds(e.month.value||currentMonth());e.from.value=b.from;e.to.value=b.to}}
  function buildUrl(){
    const u=new URL(API,location.origin);
    let from="",to="";
    if(state.mode==="month"){const b=monthBounds(e.month.value||currentMonth());from=b.from;to=b.to}
    if(state.mode==="range"){from=e.from.value;to=e.to.value}
    const v={from,to,company:e.company.value.trim(),vehicle:e.vehicle.value.trim(),search:e.search.value.trim(),sort:e.sort.value||"desc"};
    Object.entries(v).forEach(([k,x])=>{if(x)u.searchParams.set(k,x)});u.searchParams.set("_",Date.now());return u.toString()
  }

  function summary(){
    const d=state.unloads.map(durationValue).filter(Number.isFinite),avg=d.length?Math.round(d.reduce((a,b)=>a+b,0)/d.length):null,max=d.length?Math.max(...d):null,ab=state.unloads.filter(abnormal).length;
    setText(e.troubleKpi,state.issues.length);setText(e.unloadKpi,state.unloads.length);setText(e.abnormalKpi,ab);
    setText(e.averageKpi,avg==null?"-":durationShort(avg));setText(e.averageUnit,avg==null?"":"평균");setText(e.maxKpi,max==null?"-":durationShort(max));setText(e.maxUnit,max==null?"":"최장");
    setText(e.troubleTabCount,state.issues.length);setText(e.unloadTabCount,state.unloads.length)
  }
  function groupStats(){
    const company=new Map(),silo=new Map();
    state.unloads.forEach(x=>{
      const c=x.companyName||"미입력",r=x.siloRoute||"미지정",m=durationValue(x);
      if(Number.isFinite(m)){
        const a=company.get(c)||[];a.push(x);company.set(c,a);
        const b=silo.get(r)||[];b.push(x);silo.set(r,b)
      }
    });

    const companyRows=[...company].map(([name,items])=>{
      const ds=items.map(durationValue).filter(Number.isFinite),sum=ds.reduce((a,b)=>a+b,0);
      return {name,count:items.length,avg:Math.round(sum/ds.length),min:Math.min(...ds),max:Math.max(...ds),abnormal:items.filter(abnormal).length}
    }).sort((a,b)=>a.name.localeCompare(b.name,"ko"));

    if(!companyRows.length){
      e.companyStats.innerHTML=`<div class="analytics-empty">조회 조건의 하역시간 데이터가 없습니다.</div>`;
    }else{
      e.companyStats.innerHTML=`
        <div class="analytics-table-wrap">
          <table class="analytics-table">
            <thead>
              <tr><th>업체</th><th>건수</th><th>평균</th><th>최단</th><th>최장</th><th>이상</th></tr>
            </thead>
            <tbody>
              ${companyRows.map(x=>`
                <tr>
                  <td>${esc(x.name)}</td>
                  <td>${x.count}</td>
                  <td class="metric">${esc(durationShort(x.avg))}</td>
                  <td>${esc(durationShort(x.min))}</td>
                  <td>${esc(durationShort(x.max))}</td>
                  <td class="${x.abnormal?"warn":""}">${x.abnormal||"-"}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      `;
    }

    const siloRows=[...silo].map(([name,items])=>{
      const ds=items.map(durationValue).filter(Number.isFinite);
      return {name,count:items.length,avg:Math.round(ds.reduce((a,b)=>a+b,0)/ds.length)}
    }).sort((a,b)=>b.count-a.count);

    if(!siloRows.length){
      e.siloStats.innerHTML=`<div class="analytics-empty">Silo 데이터가 없습니다.</div>`;
    }else{
      e.siloStats.innerHTML=`
        <div class="silo-summary">
          ${siloRows.slice(0,7).map(x=>`
            <div class="silo-summary__row">
              <span>${esc(x.name)}</span>
              <strong>${esc(durationShort(x.avg))}</strong>
              <small>${x.count}건</small>
            </div>
          `).join("")}
        </div>
      `;
    }

    // 하역 시간이 없는 기록은 위 표에서 빠지므로 건수도 나눠 적는다(표의 합과 맞게).
    const timed=state.unloads.filter(x=>Number.isFinite(durationValue(x))).length,untimed=state.unloads.length-timed;
    setText(e.analyticsStatus,`${timed}건 하역 기준${untimed?` · 시각 미입력 ${untimed}건 제외`:""}`)
  }

  function photoHtml(x){const p=Array.isArray(x.photos)?x.photos:[];if(!p.length)return `<span class="photo-empty">-</span>`;let h=p.slice(0,2).map(v=>`<button class="thumb" type="button" data-action="photo" data-url="${esc(v.url)}"><img src="${esc(v.url)}" alt="샘플 사진" loading="lazy"></button>`);if(p.length>2)h.push(`<span class="more">+${p.length-2}</span>`);return `<div class="photo-list">${h.join("")}</div>`}
  function troubleActionsHtml(x){
    const actions=[];
    if(canEditTrouble())actions.push(`<button class="btn ghost" type="button" data-action="edit-trouble" data-id="${esc(x.id)}">수정</button>`);
    if(canDeleteRecord())actions.push(`<button class="btn danger" type="button" data-action="delete-trouble" data-id="${esc(x.id)}">삭제</button>`);
    return actions.length?`<div class="row-actions">${actions.join("")}</div>`:""
  }
  function unloadActionsHtml(x){
    const actions=[];
    if(canEditUnloading())actions.push(`<button class="btn ghost" type="button" data-action="edit-unload" data-id="${esc(x.id)}">수정</button>`);
    if(canDeleteRecord())actions.push(`<button class="btn danger" type="button" data-action="delete-unload" data-id="${esc(x.id)}">삭제</button>`);
    return actions.length?`<div class="row-actions">${actions.join("")}</div>`:""
  }
  /* SOLID_FUEL_ISSUE_VIEW_V1: source records retain their own edit permissions and IDs. */
  function issueTextParts(item){
    const clean=value=>String(value??"").replace(/\r\n?/g,"\n").trim();
    const equipment=clean(item.equipment),note=clean(item.note),unloadingNote=clean(item.unloadingNote);
    const detail=equipment||note||unloadingNote||"상세 미입력";
    const notes=[],seen=new Set([detail]);
    for(const [label,value] of [["비고 / 조치내용",note],["하역 비고",unloadingNote]]){
      if(value&&!seen.has(value)){notes.push({label,text:value});seen.add(value)}
    }
    return {detail,notes}
  }
  function issueActionsHtml(item){
    if(item.sourceEntity!=="unloading")return troubleActionsHtml(item);
    // An issue view never turns a remark removal into deletion of the entire receipt.
    return canEditUnloading()?`<div class="row-actions"><button class="btn ghost" type="button" data-action="edit-unload" data-id="${esc(item.id)}" title="원본 하역 기록 수정">수정</button></div>`:""
  }
  function troubleTable(){
    e.troubleBody.replaceChildren();
    if(!state.issues.length){e.troubleBody.innerHTML=`<tr><td colspan="8" class="empty">조회 조건에 해당하는 이슈내역이 없습니다.</td></tr>`;return}
    state.issues.forEach((x,i)=>{
      const tr=document.createElement("tr"),parts=issueTextParts(x);
      const notes=parts.notes.map(part=>`<div class="sf-issue-line"><span class="sf-issue-label">${esc(part.label)}</span><span class="sf-issue-text">${esc(part.text)}</span></div>`).join("")||"-";
      tr.dataset.issueSource=x.sourceEntity||"trouble";
      tr.innerHTML=`<td class="no">${i+1}</td><td class="date">${esc(String(x.occurrenceDate||"").replace(/-/g,".")||"-")}</td><td class="company">${esc(x.companyName||"-")}</td><td class="vehicle">${esc(x.vehicleNo||"-")}</td><td class="equipment">${x.sourceEntity==="unloading"?'<span class="sf-issue-source">하역 비고</span>':""}<span class="sf-issue-text">${esc(parts.detail)}</span></td><td class="photo">${photoHtml(x)}</td><td class="note">${notes}</td><td class="actions">${issueActionsHtml(x)}</td>`;
      e.troubleBody.append(tr)
    })
  }
  /* ---------- 아래 목록이 볼 수 있는 날짜 범위(SOLID_FUEL_LIST_RANGE_V1) ---------- */
  function extraUnloads(){return [...listRange.months.values()].flatMap(x=>x.rows)}
  function listCovers(from,to){return (!listRange.from||from>=listRange.from)&&(!listRange.to||to<=listRange.to)}
  function monthsBetween(from,to){
    const months=[],last=to.slice(0,7);let [y,m]=from.slice(0,7).split("-").map(Number);
    for(let i=0;i<24;i++){
      const month=`${y}-${String(m).padStart(2,"0")}`;months.push(month);
      if(month>=last)break;
      m+=1;if(m>12){m=1;y+=1}
    }
    return months
  }
  // 보려는 날짜 가운데 위 조회 결과에 들어 있지 않은 달
  function missingMonths(from,to){
    return monthsBetween(from,to).filter(month=>{
      const b=monthBounds(month);
      return !listCovers(from>b.from?from:b.from,to<b.to?to:b.to)
    })
  }
  function listRangeStatus(from,to){
    const found=missingMonths(from,to).map(month=>listRange.months.get(month)?.status||"needed");
    return ["failed","loading","needed"].find(status=>found.includes(status))||"ready"
  }
  async function ensureListRange(from,to){
    if(state.loading)return;
    const months=missingMonths(from,to).filter(month=>{const known=listRange.months.get(month);return !known||known.status==="failed"});
    if(!months.length)return;
    const generation=listRange.generation;
    months.forEach(month=>listRange.months.set(month,{status:"loading",rows:[]}));
    unloadTable();
    await Promise.all(months.map(async month=>{
      const url=new URL(API,location.origin);
      Object.entries({...monthBounds(month),...listRange.filters}).forEach(([key,value])=>{if(value)url.searchParams.set(key,value)});
      url.searchParams.set("_",Date.now());
      let found={status:"failed",rows:[]};
      try{
        const response=await api(url.toString(),{headers:headers()});
        found={status:"ready",rows:Array.isArray(response.unloadingLogs)?response.unloadingLogs:[]}
      }catch(err){console.error("하역기록 추가 조회 실패:",err)}
      if(generation===listRange.generation)listRange.months.set(month,found)
    }));
    if(generation===listRange.generation)unloadTable()
  }
  function unloadKey(x){return x.id||[x.unloadingDate,x.arrivalTime,x.departureTime,x.companyName,x.vehicleNo,x.receiptTons].join("|")}
  // 서버와 같은 순서: 날짜(정렬 방향) → 출고 시각 있는 것 먼저 → 출고 시각 → id
  function listedUnloads(){
    const base=state.unloads.map(row=>({row,extra:false})),more=extraUnloads();
    if(!more.length)return base;
    const known=new Set(state.unloads.map(unloadKey)),direction=listRange.filters.sort==="asc"?1:-1,textOf=value=>String(value||"");
    return [...base,...more.filter(row=>!known.has(unloadKey(row))).map(row=>({row,extra:true}))].sort((a,b)=>
      direction*textOf(a.row.unloadingDate).localeCompare(textOf(b.row.unloadingDate))||
      Number(!a.row.departureTime)-Number(!b.row.departureTime)||
      textOf(a.row.departureTime).localeCompare(textOf(b.row.departureTime))||
      textOf(a.row.id).localeCompare(textOf(b.row.id)))
  }
  window.__solidFuelList={covers:listCovers,status:listRangeStatus,ensure:ensureListRange,filtered:()=>Boolean(listRange.filters.company||listRange.filters.vehicle||listRange.filters.search)};
  // 저장한 차가 아래 목록에 보이게 그 날짜로 옮긴다(이미 보이는 목록이면 그대로 둔다).
  function showSavedDate(date){
    if(!/^20\d\d-\d\d-\d\d$/.test(String(date||""))||typeof CustomEvent!=="function"||!document.dispatchEvent)return;
    document.dispatchEvent(new CustomEvent("solid-fuel:show-date",{detail:{date}}))
  }

  function unloadTable(){
    const rows=listedUnloads();
    e.unloadBody.replaceChildren();if(!rows.length){e.unloadBody.innerHTML=`<tr data-list-empty="1"><td colspan="12" class="empty">조회 조건에 해당하는 하역시간 내역이 없습니다.</td></tr>`;return}
    rows.forEach(({row:x,extra},i)=>{const tr=document.createElement("tr"),m=durationValue(x),cls=Number.isFinite(m)?(m>=180?"is-very-long":m>=120?"is-long":""):"",noDeparture=missingDeparture(x);if(abnormal(x))tr.classList.add("abnormal-row");if(extra)tr.dataset.extra="1";if(noDeparture)tr.dataset.missingDeparture=String(x.receiptTons);tr.innerHTML=`<td class="no">${i+1}</td><td class="date">${esc(String(x.unloadingDate||"").replace(/-/g,".")||"-")}</td><td class="clock">${esc(x.arrivalTime||"-")}</td><td class="clock">${noDeparture?`<span class="sf-missing-departure" title="출고 시각이 없어 마감 입고량에서 빠집니다.">없음</span>`:esc(x.departureTime||"-")}</td><td class="duration"><span class="duration-badge ${cls}">${esc(durationShort(m))}</span></td><td class="fuel-type"><span class="fuel-pill ${x.fuelType?"is-"+esc(x.fuelType):""}">${esc(fuelTypeLabel(x.fuelType))}</span></td><td class="receipt-ton">${x.receiptTons==null?"-":esc(Number(x.receiptTons).toLocaleString("ko-KR",{maximumFractionDigits:6}))+" t"}</td><td class="company">${esc(x.companyName||"-")}</td><td class="vehicle">${esc(x.vehicleNo||"-")}</td><td class="silo"><span class="silo-pill">${esc(x.siloRoute||"-")}</span></td><td class="unload-note">${esc(x.note||"-")}</td><td class="actions">${unloadActionsHtml(x)}</td>`;e.unloadBody.append(tr)})
  }
  function render(){syncAccessMode();companyLists();summary();groupStats();troubleTable();unloadTable();setText(e.status,`${state.issues.length}건 조회 완료`);setText(e.unloadStatus,`${state.unloads.length}건 조회 완료`);renderCompanyManager();setBusy()}

  async function load(){
    if(state.loading)return;
    state.loading=true;setBusy();
    setText(e.status,"조회 중...");setText(e.unloadStatus,"조회 중...");
    const query=new URL(buildUrl()),param=key=>query.searchParams.get(key)||"";
    // 앞서 따로 불러오던 달은 새 조회 조건과 섞이지 않게 버린다.
    listRange.generation+=1;listRange.months.clear();
    try{
      const r=await api(query.toString(),{headers:headers()});
      state.troubles=Array.isArray(r.items)?r.items:[];
      state.unloads=Array.isArray(r.unloadingLogs)?r.unloadingLogs:[];
      state.issues=Array.isArray(r.issueItems)?r.issueItems:state.troubles.map(x=>({...x,sourceEntity:"trouble",sourceRecord:x}));
      state.companies=Array.isArray(r.companies)?r.companies:[];
      state.filterCompanies=Array.isArray(r.filterCompanies)?r.filterCompanies:state.companies;
      state.companyDirectory=Array.isArray(r.companyDirectory)?r.companyDirectory:state.companies.map(name=>({name,isActive:true}));
      state.user=r.user&&typeof r.user==="object"?r.user:null;
      state.permissions=normalizePermissions(r.permissions);
      listRange.from=param("from");listRange.to=param("to");
      listRange.filters={company:param("company"),vehicle:param("vehicle"),search:param("search"),sort:param("sort")||"desc"};
      render()
    }catch(err){
      console.error(err);
      state.troubles=[];state.unloads=[];state.issues=[];state.user=null;state.permissions=normalizePermissions(null);
      // 조회에 실패한 화면에서 날짜 단추가 '기록 없음'으로 보이지 않게, 불러온 범위도 비운다.
      listRange.from="";listRange.to="";listRange.filters={};
      render();
      setText(e.status,"조회 실패");setText(e.unloadStatus,"조회 실패");
      e.troubleBody.innerHTML=`<tr><td colspan="8" class="empty">${esc(err.message||"조회 실패")}</td></tr>`;
      e.unloadBody.innerHTML=`<tr><td colspan="12" class="empty">${esc(err.message||"조회 실패")}</td></tr>`
    }finally{
      state.loading=false;setBusy();
      document.documentElement.dataset.solidFuelLoaded="1";
      document.dispatchEvent(new Event("solid-fuel:loaded"))
    }
  }
  function switchTab(tab){state.tab=tab;document.querySelectorAll("[data-tab]").forEach(b=>b.classList.toggle("is-active",b.dataset.tab===tab));document.querySelectorAll("[data-tab-panel]").forEach(p=>{const active=p.dataset.tabPanel===tab;p.classList.toggle("is-active",active);p.hidden=!active})}


  function recordKind(){
    return e.rTrouble?.checked?"trouble":"unloading"
  }
  function hasTroubleDraft(){
    return Boolean(e.rEquipment.value.trim()||e.rFiles.files.length)
  }
  function syncRecordKind(){
    const trouble=recordKind()==="trouble",active=document.activeElement;
    // Keep a filled draft visible after unchecking so it can be edited or cleared.
    e.rTroubleFields.hidden=!trouble&&!hasTroubleDraft();
    e.rTrouble?.setAttribute("aria-expanded",String(!e.rTroubleFields.hidden));
    e.rEquipment.required=false;
    e.rFiles.disabled=!canUploadPhoto();
    if(e.rFilesClear)e.rFilesClear.hidden=!e.rFiles.files.length||!canUploadPhoto();
    if(active&&((e.rTroubleFields.hidden&&e.rTroubleFields.contains(active))||(active===e.rFilesClear&&e.rFilesClear.hidden)))e.rTrouble?.focus();
    setText(e.rSave,"하역 기록 저장")
  }
  function updateRecordDuration(){
    const m=durationBetween(e.rArrival.value,e.rDeparture.value);
    e.rDuration.value=m==null?"미입력":durationText(m);
    markOvernight(e.rDateHint,e.rArrival,e.rDeparture)
  }
  function resetRecordForm(date,fuelType){
    e.rForm.reset();
    populateSiloSelect(e.rSilo);
    clearTimeInvalid(e.rArrival,e.rStatus);clearTimeInvalid(e.rDeparture,e.rStatus);
    if(e.rTrouble)e.rTrouble.checked=false;
    e.rDate.value=date;
    e.rFuelType.value=fuelType;
    e.rReceiptTons.value="";
    companyLists();
    e.rCompany.value="";
    e.rDuration.value="미입력";
    e.rEquipment.value="";
    e.rFiles.value="";
    markOvernight(e.rDateHint,e.rArrival,e.rDeparture);
    setEditorStatus(e.rStatus,"",false);
    syncRecordKind();
    rememberDraft(e.rForm)
  }
  function openRecord(){
    if(!canCreateRecord())return;
    state.savedTrucks=0;setText(e.rCancel,"취소");
    resetRecordForm(today(),"");
    e.rModal.hidden=false;
    document.body.style.overflow="hidden";
    setTimeout(()=>e.rDate.focus(),0)
  }
  /* SOLID_FUEL_NEXT_TRUCK_V1 (2026-12-25)
     여러 대를 한꺼번에 등록할 때: 일자와 연료 구분은 두고 나머지를 비워 다음 차를 바로 적는다.
     적는 동안 화면이 바뀌지 않게, 뒤에 가려진 목록은 이 창을 닫을 때 다시 불러온다. */
  function continueRecord(saved){
    state.savedTrucks=(state.savedTrucks||0)+1;
    state.savedDate=saved.unloadingDate||state.savedDate||"";
    state.listStale=true;
    resetRecordForm(saved.unloadingDate,saved.fuelType);
    setText(e.rCancel,"닫기");
    setEditorStatus(e.rStatus,`${state.savedTrucks}대째 저장했습니다 · ${saved.unloadingDate.replace(/-/g,".")||"일자 없음"} ${fuelTypeLabel(saved.fuelType)} ${tonsText(saved.receiptTons)}${saved.vehicleNo?` · ${saved.vehicleNo}`:""} — 다음 차를 적어 주세요.`);
    e.rStatus.classList?.add("is-saved");
    // 휴대폰에서는 자판이 올라오며 저장 안내를 가리므로, 입고량 칸으로 옮기지 않고 안내부터 보여 준다.
    if(window.matchMedia?.("(max-width:760px)")?.matches){document.activeElement?.blur?.();e.rStatus.scrollIntoView?.({block:"center"})}
    else e.rReceiptTons.focus()
  }
  async function showSavedList(date){
    state.listStale=false;state.savedDate="";
    switchTab("unload");
    await load();
    showSavedDate(date)
  }
  function closeRecord(){
    e.rModal.hidden=true;
    if(e.photoModal.hidden&&e.tModal.hidden&&e.uModal.hidden&&e.companyModal.hidden&&e.cModal.hidden)document.body.style.overflow="";
    setEditorStatus(e.rStatus,"",false)
  }
  function askCloseRecord(){
    if(state.saving||!mayClose(e.rForm))return;
    closeRecord();
    if(state.listStale)showSavedList(state.savedDate)
  }
  async function saveRecord(ev,{next=false}={}){
    ev.preventDefault();
    if(state.saving||!canCreateRecord())return;
    const kind=recordKind(),files=[...e.rFiles.files],fileSelection=e.rFiles.files;
    if(kind!=="trouble"&&hasTroubleDraft()){
      syncRecordKind();
      setEditorStatus(e.rStatus,"작성한 이슈내역 또는 사진이 있습니다. Trouble을 체크하거나 해당 내용을 비운 뒤 저장해 주세요.");
      e.rTrouble?.focus();
      return
    }
    if(kind==="trouble"&&canUploadPhoto()){
      if(files.length>4){setEditorStatus(e.rStatus,"샘플 사진은 최대 4장까지 선택해 주세요.");return}
      const invalid=files.find(file=>!Number(file.size)||file.size>10*1024*1024||! /\.(?:jpe?g|png|webp|heic|heif)$/i.test(file.name));
      if(invalid){setEditorStatus(e.rStatus,"샘플 사진의 형식과 용량을 확인해 주세요. 사진은 장당 10MB까지 저장할 수 있습니다.");return}
    }
    const times=validatedEditorTimes(e.rArrival,e.rDeparture,e.rStatus);
    if(!times)return updateRecordDuration();
    if(!requireRecordDate(e.rDate,e.rStatus))return;
    const receipt=validateReceiptPair(e.rFuelType,e.rReceiptTons,e.rStatus,{required:true});
    if(!receipt)return;
    const common={
      unloadingDate:e.rDate.value,
      fuelType:receipt.fuelType,
      receiptTons:receipt.receiptTons,
      arrivalTime:times.arrivalTime,
      departureTime:times.departureTime,
      companyName:e.rCompany.value.trim(),
      vehicleNo:e.rVehicle.value.trim(),
      siloRoute:e.rSilo.value,
      note:e.rNote.value.trim()
    };
    if(!confirmUnusualTons(common,e.rReceiptTons,e.rStatus)||!confirmMissingDeparture(common,e.rDeparture,e.rStatus))return;
    const payload={entity:kind==="trouble"?"combined":"unloading",...common};
    if(kind==="trouble"){
      payload.occurrenceDate=common.unloadingDate;
      payload.equipment=e.rEquipment.value.trim()
    }
    let saved=null;
    state.saving=true;setBusy();
    setEditorStatus(e.rStatus,"하역 기록을 저장하는 중입니다.");
    try{
      saved=await api(API,{method:"POST",headers:headers({"Content-Type":"application/json"}),body:JSON.stringify(payload)});
      notifyReceiptChanged(common.unloadingDate);
      if(kind==="trouble"&&canUploadPhoto()&&files.length){
        const troubleId=saved.troubleId||saved.recordId||saved.id;
        if(!troubleId)throw new Error("이슈 사진 연결 ID를 확인하지 못했습니다.");
        setEditorStatus(e.rStatus,"기록 저장 완료 · 샘플 사진 업로드 중...");
        await upload(troubleId,files)
      }
      if(next)continueRecord(common);
      else{closeRecord();await showSavedList(common.unloadingDate)}
    }catch(err){
      console.error("통합 기록 저장 실패:",err);
      if(saved){
        // A photo failure must not leave the new-record form able to POST the receipt again.
        const troubleId=saved.troubleId||saved.recordId||saved.id;
        closeRecord();
        state.listStale=false;state.savedDate="";
        switchTab("trouble");
        await load();
        let record=troubleById(troubleId);
        if(!record){
          try{
            record=await readTroubleById(troubleId)
          }catch(_){/* Keep the successful receipt saved even when recovery cannot be read. */}
        }
        if(record&&canEditTrouble()){
          openTrouble(record);
          try{e.tFiles.files=fileSelection}catch(_){/* The user may reselect photos in the existing editor. */}
          setEditorStatus(e.tStatus,`하역 기록은 저장됐습니다. 사진 업로드를 다시 시도해 주세요. ${err.message||""}`)
        }else{
          alert("하역 기록은 저장됐지만 사진 업로드에 실패했습니다. 저장된 이슈내역에서 수정하여 사진을 다시 첨부해 주세요.")
        }
      }else{
        setEditorStatus(e.rStatus,err.message||"저장 실패")
      }
    }finally{
      state.saving=false;setBusy()
    }
  }

  function existingPhotos(x){const p=Array.isArray(x?.photos)?x.photos:[];e.existing.replaceChildren();e.existing.hidden=!p.length;p.forEach(v=>{const d=document.createElement("div");d.className="existing-photo";const deleteControl=!v.legacy&&canUploadPhoto()?`<button class="photo-delete" type="button" data-action="delete-photo" data-photo-id="${esc(v.id)}">삭제</button>`:`<span>${v.legacy?"원본":""}</span>`;d.innerHTML=`<button class="thumb" style="width:100%;height:90px;border:0;border-radius:0" type="button" data-action="photo" data-url="${esc(v.url)}"><img src="${esc(v.url)}" alt="샘플 사진"></button><div class="existing-meta"><span>${esc(v.name||"샘플 사진")}</span>${deleteControl}</div>`;e.existing.append(d)})}
  function openTrouble(x=null){if(!canEditTrouble())return;e.tTitle.textContent="이슈내역 수정";e.tId.value=x?.id||"";e.tVersion.value=x?.version||"";e.tDate.value=x?.occurrenceDate||today();companyLists();ensureOption(e.tCompany,x?.companyName||"");e.tCompany.value=x?.companyName||"";e.tVehicle.value=x?.vehicleNo||"";e.tEquipment.value=x?.equipment||"";e.tNote.value=x?.note||"";e.tFiles.value="";e.tFiles.disabled=!canUploadPhoto();existingPhotos(x);setEditorStatus(e.tStatus,"",false);rememberDraft(e.tForm);e.tModal.hidden=false;document.body.style.overflow="hidden";setTimeout(()=>e.tDate.focus(),0)}
  function closeTrouble(){e.tModal.hidden=true;if(e.photoModal.hidden&&e.uModal.hidden&&e.rModal.hidden&&e.companyModal.hidden&&e.cModal.hidden)document.body.style.overflow="";setEditorStatus(e.tStatus,"",false)}
  function askCloseTrouble(){if(!state.saving&&mayClose(e.tForm))closeTrouble()}
  async function upload(id,files){if(!canUploadPhoto())return;const a=[...(files||[])];if(!a.length)return;const f=new FormData();f.set("recordId",id);a.forEach(x=>f.append("files",x));await api(API,{method:"POST",headers:headers(),body:f})}
  async function saveTrouble(ev){ev.preventDefault();if(state.saving||!canEditTrouble())return;const id=e.tId.value.trim(),editing=!!id,p={entity:"trouble",occurrenceDate:e.tDate.value,companyName:e.tCompany.value.trim(),vehicleNo:e.tVehicle.value.trim(),equipment:e.tEquipment.value.trim(),note:e.tNote.value.trim()};if(editing){p.id=id;p.version=Number(e.tVersion.value||0)}state.saving=true;setBusy();setEditorStatus(e.tStatus,editing?"수정 내용을 저장하는 중입니다.":"Trouble 기록을 저장하는 중입니다.");try{const r=await api(API,{method:editing?"PUT":"POST",headers:headers({"Content-Type":"application/json"}),body:JSON.stringify(p)});const saved=editing?id:(r.recordId||r.id);if(r.version)e.tVersion.value=String(r.version);if(canUploadPhoto()&&e.tFiles.files.length){setEditorStatus(e.tStatus,"기록 저장 완료 · 샘플 사진 업로드 중...");await upload(saved,e.tFiles.files)}closeTrouble();await load()}catch(err){setEditorStatus(e.tStatus,err.message||"저장 실패");if(err.status===409)await load()}finally{state.saving=false;setBusy()}}

  function updateUnloadDuration(){const m=durationBetween(e.uArrival.value,e.uDeparture.value);e.uDuration.value=m==null?"미입력":durationText(m);markOvernight(e.uDateHint,e.uArrival,e.uDeparture)}
  function openUnload(x=null){
    if(!canEditUnloading())return;
    e.uTitle.textContent="하역시간 수정";
    e.uId.value=x?.id||"";
    e.uVersion.value=x?.version||"";
    e.uDate.value=x?.unloadingDate||today();
    e.uFuelType.value=x?.fuelType||"";
    e.uReceiptTons.value=x?.receiptTons==null?"":String(x.receiptTons);
    e.uArrival.value=x?.arrivalTime||"";
    e.uDeparture.value=x?.departureTime||"";
    normalizeTimeInput(e.uArrival);normalizeTimeInput(e.uDeparture);
    companyLists();ensureOption(e.uCompany,x?.companyName||"");e.uCompany.value=x?.companyName||"";
    e.uVehicle.value=x?.vehicleNo||"";
    populateSiloSelect(e.uSilo,x?.siloRoute||"",true);
    e.uNote.value=x?.note||"";
    updateUnloadDuration();setEditorStatus(e.uStatus,"",false);
    rememberDraft(e.uForm);
    e.uModal.hidden=false;document.body.style.overflow="hidden";setTimeout(()=>e.uDate.focus(),0)
  }
  function closeUnload(){e.uModal.hidden=true;if(e.photoModal.hidden&&e.tModal.hidden&&e.rModal.hidden&&e.companyModal.hidden&&e.cModal.hidden)document.body.style.overflow="";setEditorStatus(e.uStatus,"",false)}
  function askCloseUnload(){if(!state.saving&&mayClose(e.uForm))closeUnload()}
  async function saveUnload(ev){
    ev.preventDefault();
    if(state.saving||!canEditUnloading())return;
    const times=validatedEditorTimes(e.uArrival,e.uDeparture,e.uStatus);
    if(!times)return updateUnloadDuration();
    if(!requireRecordDate(e.uDate,e.uStatus))return;
    const receipt=validateReceiptPair(e.uFuelType,e.uReceiptTons,e.uStatus,{required:false});
    if(!receipt)return;
    const id=e.uId.value.trim(),editing=!!id,p={
      entity:"unloading",
      unloadingDate:e.uDate.value,
      fuelType:receipt.fuelType,
      receiptTons:receipt.receiptTons,
      arrivalTime:times.arrivalTime,
      departureTime:times.departureTime,
      companyName:e.uCompany.value.trim(),
      vehicleNo:e.uVehicle.value.trim(),
      siloRoute:e.uSilo.value,
      note:e.uNote.value.trim()
    };
    if(!confirmUnusualTons(p,e.uReceiptTons,e.uStatus)||!confirmMissingDeparture(p,e.uDeparture,e.uStatus))return;
    if(editing){p.id=id;p.version=Number(e.uVersion.value||0)}
    state.saving=true;setBusy();setEditorStatus(e.uStatus,editing?"하역시간 수정 중...":"하역시간 저장 중...");
    try{
      await api(API,{method:editing?"PUT":"POST",headers:headers({"Content-Type":"application/json"}),body:JSON.stringify(p)});
      notifyReceiptChanged(p.unloadingDate);
      closeUnload();await load();
      showSavedDate(p.unloadingDate)
    }catch(err){
      setEditorStatus(e.uStatus,err.message||"저장 실패");if(err.status===409)await load()
    }finally{
      state.saving=false;setBusy()
    }
  }


  function renderCompanyManager(){
    if(!e.companyManagerList)return;
    const rows=[...(state.companyDirectory||[])].sort((a,b)=>String(a.name||"").localeCompare(String(b.name||""),"ko"));
    e.companyManagerList.replaceChildren();
    setText(e.companyManagerStatus,`${rows.length}개 업체`);
    if(!rows.length){
      e.companyManagerList.innerHTML=`<div class="company-manager__empty">등록된 업체가 없습니다.</div>`;
      return
    }
    rows.forEach(item=>{
      const row=document.createElement("div");
      row.className="company-manager__row";
      const toggleControl=canManageCompanies()?`
        <button class="btn ${item.isActive?"ghost":"secondary"}" type="button" data-company-action="toggle" data-company-name="${esc(item.name||"")}" data-next-active="${item.isActive?"0":"1"}">
          ${item.isActive?"사용중지":"다시사용"}
        </button>
      `:"";
      row.innerHTML=`
        <strong>${esc(item.name||"-")}</strong>
        <span class="company-status ${item.isActive?"":"is-inactive"}">${item.isActive?"사용중":"사용중지"}</span>
        ${toggleControl}
      `;
      e.companyManagerList.append(row)
    })
  }

  function openCompanyManager(){
    if(!canManageCompanies())return;
    renderCompanyManager();
    if(e.companyNameInput)e.companyNameInput.value="";
    rememberDraft(e.companyAddForm);
    e.companyModal.hidden=false;
    document.body.style.overflow="hidden";
    setTimeout(()=>e.companyNameInput?.focus(),0)
  }

  function closeCompanyManager(){
    e.companyModal.hidden=true;
    if(e.photoModal.hidden&&e.tModal.hidden&&e.uModal.hidden&&e.rModal.hidden&&e.cModal.hidden)document.body.style.overflow=""
  }

  function askCloseCompanyManager(){if(!state.saving&&mayClose(e.companyAddForm))closeCompanyManager()}

  async function addCompany(ev){
    ev.preventDefault();
    if(state.saving||!canManageCompanies())return;
    const name=String(e.companyNameInput?.value||"").trim();
    if(!name){
      setText(e.companyManagerStatus,"업체명을 입력해 주세요.");
      return e.companyNameInput?.focus()
    }
    state.saving=true;setBusy();setText(e.companyManagerStatus,"업체 추가 중...");
    try{
      await api(API,{method:"POST",headers:headers({"Content-Type":"application/json"}),body:JSON.stringify({entity:"company",companyName:name})});
      e.companyNameInput.value="";
      await load();
      renderCompanyManager()
    }catch(err){
      setText(e.companyManagerStatus,err.message||"업체 추가 실패")
    }finally{
      state.saving=false;setBusy()
    }
  }

  async function toggleCompany(name,isActive){
    if(state.saving||!name||!canManageCompanies())return;
    state.saving=true;setBusy();setText(e.companyManagerStatus,"업체 상태 변경 중...");
    try{
      await api(API,{method:"PUT",headers:headers({"Content-Type":"application/json"}),body:JSON.stringify({entity:"company",companyName:name,isActive})});
      await load();
      renderCompanyManager()
    }catch(err){
      setText(e.companyManagerStatus,err.message||"업체 상태 변경 실패")
    }finally{
      state.saving=false;setBusy()
    }
  }

  /* SOLID_FUEL_CONTACT_PURE_HELPERS_START */
  function contactDial(value){
    const source=String(value??"");
    if(/[\x00-\x1f\x7f]/.test(source))return "";
    const raw=source.trim();
    if(raw.length>40||!/^[+]?[0-9 ()-]+$/.test(raw))return "";
    const digits=raw.replace(/[^0-9]/g,"");
    return digits.length>=7&&digits.length<=15?(raw.startsWith("+")?"+":"")+digits:""
  }
  function contactMatches(row,search){
    const needle=String(search??"").trim().toLocaleLowerCase("ko");
    if(!needle)return true;
    const text=[row.companyName,row.driverName,row.phoneNumber].map(v=>String(v??"").toLocaleLowerCase("ko")).join(" ");
    if(text.includes(needle))return true;
    const digits=needle.replace(/[^0-9]/g,"");
    return /^[+0-9 ()-]+$/.test(needle)&&digits.length>0&&String(row.phoneNumber??"").replace(/[^0-9]/g,"").includes(digits)
  }
  /* SOLID_FUEL_CONTACT_PURE_HELPERS_END */

  function contactNotice(message,error=false){
    setText(e.cStatus,message);e.cStatus.classList.toggle("is-error",error)
  }
  function contactFormNotice(message,error=false){
    setEditorStatus(e.cFormStatus,message,!!message);e.cFormStatus.classList.toggle("is-error",error)
  }
  function setContactBusy(){
    const saving=contactsState.saving,blocked=saving||contactsState.loading;
    [e.cClose,e.cDone,e.cCancel].forEach(button=>{button.disabled=saving});
    e.cRefresh.disabled=blocked;e.cNew.disabled=blocked||!contactsState.canManage;
    e.cSave.disabled=blocked||!contactsState.canManage||contactsState.conflict;
    [e.cCompany,e.cDriver,e.cPhone].forEach(input=>{input.disabled=saving});
    e.cList.querySelectorAll("[data-contact-action]").forEach(button=>{button.disabled=blocked||!contactsState.canManage});
    e.cForm.setAttribute("aria-busy",String(saving));e.cList.setAttribute("aria-busy",String(contactsState.loading))
  }
  function renderContacts(){
    const rows=contactsState.rows.filter(row=>contactMatches(row,e.cSearch.value));
    setText(e.cCount,contactsState.rows.length);
    e.cCompanyList.replaceChildren();
    const companies=[...new Set([...contactsState.companies,...contactsState.rows.map(row=>row.companyName)].filter(Boolean))].sort((a,b)=>String(a).localeCompare(String(b),"ko"));
    companies.forEach(name=>{const choice=document.createElement("option");choice.value=String(name);e.cCompanyList.append(choice)});
    if(contactsState.loading&&!contactsState.loaded){
      e.cList.innerHTML='<tr><td class="contact-empty" colspan="4">연락처를 불러오는 중입니다.</td></tr>'
    }else if(contactsState.failed){
      e.cList.innerHTML='<tr><td class="contact-empty" colspan="4">연락처를 불러오지 못했습니다. 새로고침으로 다시 시도해 주세요.</td></tr>'
    }else if(!rows.length){
      e.cList.innerHTML=`<tr><td class="contact-empty" colspan="4">${contactsState.rows.length?"검색 결과가 없습니다.":"아직 등록된 연락처가 없습니다. 위의 연락처 등록 버튼으로 추가해 주세요."}</td></tr>`
    }else{
      e.cList.innerHTML=rows.map(row=>{
        const dial=contactDial(row.phoneNumber);
        const phone=dial?`<a class="contact-phone" href="tel:${dial}" aria-label="${esc(row.driverName)} ${esc(row.phoneNumber)} 전화 걸기"><span aria-hidden="true">☎</span> ${esc(row.phoneNumber)}</a>`:`<span class="contact-phone is-invalid">${esc(row.phoneNumber)}</span>`;
        return `<tr><td class="contact-company" data-label="업체"><strong>${esc(row.companyName)}</strong></td><td class="contact-driver" data-label="기사">${esc(row.driverName)}</td><td class="contact-number" data-label="전화번호">${phone}</td><td class="contact-actions" data-label="관리">${contactsState.canManage?`<button class="btn ghost" type="button" data-contact-action="edit" data-contact-id="${esc(row.id)}" aria-label="${esc(row.driverName)} 연락처 수정">수정</button><button class="btn danger" type="button" data-contact-action="delete" data-contact-id="${esc(row.id)}" aria-label="${esc(row.driverName)} 연락처 삭제">삭제</button>`:"-"}</td></tr>`
      }).join("")
    }
    if(!contactsState.loading&&!contactsState.failed)contactNotice(e.cSearch.value.trim()?`${rows.length}명 검색 · 전체 ${contactsState.rows.length}명`:`총 ${contactsState.rows.length}명의 연락처`);
    e.cNew.hidden=!contactsState.canManage;setContactBusy()
  }
  async function loadContacts(){
    if(contactsState.loading||contactsState.saving)return false;
    contactsState.loading=true;contactsState.failed=false;
    contactNotice("연락처 조회 중…");renderContacts();
    try{
      const url=new URL(API,location.origin);url.searchParams.set("entity","contact");
      const response=await api(url,{headers:headers()});
      contactsState.rows=(Array.isArray(response.contacts)?response.contacts:[]).filter(row=>row&&typeof row==="object").sort((a,b)=>String(a.companyName).localeCompare(String(b.companyName),"ko")||String(a.driverName).localeCompare(String(b.driverName),"ko"));
      contactsState.companies=Array.isArray(response.companies)?response.companies:[];
      contactsState.canManage=response.permissions?.canManageContacts===true;contactsState.loaded=true;
      return true
    }catch(err){
      contactsState.failed=true;contactsState.rows=[];contactsState.canManage=false;
      contactNotice(err.message||"연락처 조회에 실패했습니다.",true);
      return false
    }finally{
      contactsState.loading=false;renderContacts()
    }
  }
  function openContacts(){
    if(!state.user||state.saving)return;
    contactsState.opener=document.activeElement;
    e.cModal.hidden=false;document.body.style.overflow="hidden";
    setTimeout(()=>{if(!e.cModal.hidden)e.cSearch.focus()},0);
    loadContacts()
  }
  function closeContacts(){
    if(contactsState.saving)return;
    e.cModal.hidden=true;e.cForm.hidden=true;contactsState.editingId="";contactsState.conflict=false;
    e.cForm.reset();contactFormNotice("");
    if([e.rModal,e.tModal,e.uModal,e.companyModal,e.photoModal].every(modal=>modal.hidden))document.body.style.overflow="";
    if(contactsState.opener?.isConnected&&!contactsState.opener.hidden)contactsState.opener.focus()
  }
  function startContactEditor(row=null){
    if(contactsState.saving||!contactsState.canManage)return;
    contactsState.editingId=row?.id||"";contactsState.version=Number(row?.version||0);contactsState.conflict=false;
    e.cEditorTitle.textContent=row?"연락처 수정":"연락처 등록";
    e.cCompany.value=row?.companyName||"";e.cDriver.value=row?.driverName||"";e.cPhone.value=row?.phoneNumber||"";
    contactFormNotice("");e.cForm.hidden=false;rememberDraft(e.cForm);setContactBusy();e.cCompany.focus()
  }
  function contactDraftFree(){return e.cForm.hidden||mayClose(e.cForm)}
  function askCloseContacts(){if(!contactsState.saving&&contactDraftFree())closeContacts()}
  function cancelContactEditor(){
    if(contactsState.saving)return;
    e.cForm.hidden=true;e.cForm.reset();contactsState.editingId="";contactsState.conflict=false;contactFormNotice("");e.cNew.focus()
  }
  async function saveContact(ev){
    ev.preventDefault();
    if(contactsState.saving||contactsState.loading||!contactsState.canManage||contactsState.conflict)return;
    const company=e.cCompany.value.trim(),driver=e.cDriver.value.trim(),phone=e.cPhone.value.trim();
    if(!company||company.length>80||/[\x00-\x1f\x7f]/.test(company)){contactFormNotice("업체명을 80자 이내로 입력해 주세요.",true);return e.cCompany.focus()}
    if(!driver||driver.length>80||/[\x00-\x1f\x7f]/.test(driver)){contactFormNotice("기사명을 80자 이내로 입력해 주세요.",true);return e.cDriver.focus()}
    if(!contactDial(phone)){contactFormNotice("전화번호를 확인해 주세요. 숫자 7~15자리와 +, 공백, 괄호, -만 사용할 수 있습니다.",true);return e.cPhone.focus()}
    const editing=!!contactsState.editingId,payload={entity:"contact",companyName:company,driverName:driver,phoneNumber:phone};
    if(editing){payload.id=contactsState.editingId;payload.version=contactsState.version}
    contactsState.saving=true;setContactBusy();contactFormNotice("연락처를 저장하고 있습니다.");
    let saved=false,conflict=false;
    try{
      await api(API,{method:editing?"PUT":"POST",headers:headers({"Content-Type":"application/json"}),body:JSON.stringify(payload)});
      saved=true;e.cForm.hidden=true;e.cForm.reset();contactsState.editingId="";contactFormNotice("")
    }catch(err){
      conflict=err.status===409;
      contactsState.conflict=conflict;
      contactFormNotice(conflict?"다른 사용자가 변경한 연락처입니다. 입력 내용은 유지했어요. 목록의 수정 버튼을 눌러 최신 내용을 확인해 주세요.":(err.message||"연락처를 저장하지 못했습니다."),true)
    }finally{contactsState.saving=false;setContactBusy()}
    if(saved||conflict){await loadContacts();if(saved&&!contactsState.failed){contactNotice("연락처를 저장했습니다.");e.cNew.focus()}}
  }
  async function deleteContact(row){
    if(!row||contactsState.saving||contactsState.loading||!contactsState.canManage)return;
    if(!confirm(`${row.companyName} · ${row.driverName} 연락처를 삭제할까요?`))return;
    contactsState.saving=true;setContactBusy();contactNotice("연락처를 삭제하고 있습니다.");
    let removed=false,conflict=false;
    try{
      const url=new URL(API,location.origin);url.searchParams.set("entity","contact");url.searchParams.set("id",row.id);url.searchParams.set("version",String(row.version));
      await api(url,{method:"DELETE",headers:headers()});removed=true;
      if(contactsState.editingId===row.id){e.cForm.hidden=true;contactsState.editingId="";e.cForm.reset();contactFormNotice("")}
    }catch(err){conflict=err.status===409;contactNotice(err.message||"연락처를 삭제하지 못했습니다.",true)}
    finally{contactsState.saving=false;setContactBusy()}
    if(removed||conflict){await loadContacts();if(!contactsState.failed)contactNotice(removed?"연락처를 삭제했습니다.":"연락처가 변경되어 목록을 새로 불러왔습니다. 확인 후 다시 시도해 주세요.",conflict)}
  }
  function bindContacts(){
    e.contactManage.addEventListener("click",openContacts);
    e.cClose.addEventListener("click",askCloseContacts);e.cDone.addEventListener("click",askCloseContacts);
    e.cNew.addEventListener("click",()=>{if(contactDraftFree())startContactEditor()});e.cCancel.addEventListener("click",()=>{if(contactDraftFree())cancelContactEditor()});
    e.cRefresh.addEventListener("click",loadContacts);e.cSearch.addEventListener("input",renderContacts);
    e.cForm.addEventListener("submit",saveContact);
    e.cList.addEventListener("click",ev=>{
      const button=ev.target.closest("[data-contact-action]");
      if(!button)return;
      const row=contactsState.rows.find(item=>item.id===button.dataset.contactId);
      if(button.dataset.contactAction==="edit"){if(contactDraftFree())startContactEditor(row)}
      else if(button.dataset.contactAction==="delete")deleteContact(row)
    });
    e.cModal.addEventListener("click",ev=>{if(ev.target===e.cModal)askCloseContacts()});
    e.cModal.addEventListener("keydown",ev=>{
      if(ev.key!=="Tab")return;
      const controls=[...e.cModal.querySelectorAll('button:not([disabled]),input:not([disabled]),a[href],[tabindex="0"]')].filter(el=>!el.closest("[hidden]")&&el.getClientRects().length);
      if(!controls.length){ev.preventDefault();return}
      const first=controls[0],last=controls[controls.length-1];
      if(ev.shiftKey&&document.activeElement===first){ev.preventDefault();last.focus()}
      else if(!ev.shiftKey&&document.activeElement===last){ev.preventDefault();first.focus()}
    })
  }

  async function delRecord(entity,x){if(!x||!canDeleteRecord())return;if(!confirm(entity==="unloading"?"하역시간 기록을 삭제할까요?":"이 Trouble 기록을 삭제할까요?\n하역 기록에 남아 있는 비고는 이슈내역에 계속 표시됩니다."))return;try{const u=new URL(API,location.origin);u.searchParams.set("id",x.id);u.searchParams.set("entity",entity);await api(u,{method:"DELETE",headers:headers()});if(entity==="unloading")notifyReceiptChanged(x.unloadingDate);await load()}catch(err){alert(err.message||"삭제 실패")}}
  async function delPhoto(id){if(!id||!canUploadPhoto()||!confirm("이 샘플 사진을 삭제할까요?"))return;try{const u=new URL(API,location.origin);u.searchParams.set("photoId",id);await api(u,{method:"DELETE",headers:headers()});const rid=e.tId.value.trim();await load();const x=await readTroubleById(rid);if(x){e.tVersion.value=x.version;existingPhotos(x)}}catch(err){setEditorStatus(e.tStatus,err.message||"사진 삭제 실패")}}

  function applyZoom(scale){const s=Math.min(4,Math.max(.25,Number(scale)||1));state.photoScale=s;e.zoomRange.value=String(Math.round(s*100));setText(e.zoomText,`${Math.round(s*100)}%`);if(e.photo.naturalWidth)e.photo.style.width=`${Math.max(1,Math.round(e.photo.naturalWidth*s))}px`}
  function fitPhoto(){if(!e.photo.naturalWidth||!e.photoStage.clientWidth)return;const sx=(e.photoStage.clientWidth-36)/e.photo.naturalWidth,sy=(e.photoStage.clientHeight-36)/e.photo.naturalHeight;applyZoom(Math.min(sx,sy))}
  function showPhoto(src){if(!src)return;e.photoModal.hidden=false;document.body.style.overflow="hidden";e.photo.onload=()=>{fitPhoto();e.photoStage.scrollTo(0,0)};e.photo.src=src}
  function closePhoto(){e.photoModal.hidden=true;e.photo.removeAttribute("src");e.photo.style.removeProperty("width");if(e.tModal.hidden&&e.uModal.hidden&&e.rModal.hidden&&e.companyModal.hidden&&e.cModal.hidden)document.body.style.overflow=""}

  function bind(){
    bindContacts();
    e.refresh.addEventListener("click",load);
    e.createRecord.addEventListener("click",openRecord);
    e.companyManage.addEventListener("click",openCompanyManager);
    e.companyAddForm.addEventListener("submit",addCompany);
    e.companyClose.addEventListener("click",askCloseCompanyManager);
    e.companyCancel.addEventListener("click",askCloseCompanyManager);
    e.companyModal.addEventListener("click",ev=>{
      const t=ev.target.closest("[data-company-action]");
      if(t?.dataset.companyAction==="toggle")return toggleCompany(t.dataset.companyName,t.dataset.nextActive==="1");
      if(ev.target===e.companyModal)askCloseCompanyManager()
    });

    e.mode.addEventListener("click",ev=>{
      const b=ev.target.closest("[data-query-mode]");
      if(b)setMode(b.dataset.queryMode)
    });
    e.form.addEventListener("submit",ev=>{ev.preventDefault();load()});
    e.reset.addEventListener("click",()=>{
      e.form.reset();e.month.value=currentMonth();e.sort.value="desc";setMode("month");load()
    });
    e.tabs.addEventListener("click",ev=>{
      const b=ev.target.closest("[data-tab]");
      if(b)switchTab(b.dataset.tab)
    });

    e.rTrouble?.addEventListener("change",syncRecordKind);
    e.rEquipment.addEventListener("input",syncRecordKind);
    e.rFiles.addEventListener("change",syncRecordKind);
    e.rFilesClear?.addEventListener("click",()=>{e.rFiles.value="";syncRecordKind()});
    [e.rArrival,e.rDeparture].forEach(x=>bindSimpleTimeInput(x,e.rStatus,updateRecordDuration));
    e.rForm.addEventListener("submit",ev=>saveRecord(ev));
    e.rSaveNext?.addEventListener("click",ev=>saveRecord(ev,{next:true}));
    e.rClose.addEventListener("click",askCloseRecord);
    e.rCancel.addEventListener("click",askCloseRecord);
    e.rModal.addEventListener("click",ev=>{if(ev.target===e.rModal)askCloseRecord()});

    e.troubleBody.addEventListener("click",ev=>{
      const t=ev.target.closest("[data-action]");if(!t)return;
      const a=t.dataset.action;
      if(a==="photo")return showPhoto(t.dataset.url);
      if(a==="edit-unload")return openUnload(unloadById(t.dataset.id));
      const x=troubleById(t.dataset.id);
      if(a==="edit-trouble")openTrouble(x);
      if(a==="delete-trouble")delRecord("trouble",x)
    });
    e.unloadBody.addEventListener("click",ev=>{
      const t=ev.target.closest("[data-action]");if(!t)return;
      const x=unloadById(t.dataset.id);
      if(t.dataset.action==="edit-unload")openUnload(x);
      if(t.dataset.action==="delete-unload")delRecord("unloading",x)
    });

    e.tForm.addEventListener("submit",saveTrouble);
    e.tClose.addEventListener("click",askCloseTrouble);
    e.tCancel.addEventListener("click",askCloseTrouble);
    e.tModal.addEventListener("click",ev=>{
      const t=ev.target.closest("[data-action]");
      if(t){
        if(t.dataset.action==="photo")return showPhoto(t.dataset.url);
        if(t.dataset.action==="delete-photo")return delPhoto(t.dataset.photoId)
      }
      if(ev.target===e.tModal)askCloseTrouble()
    });

    e.uForm.addEventListener("submit",saveUnload);
    e.uClose.addEventListener("click",askCloseUnload);
    e.uCancel.addEventListener("click",askCloseUnload);
    [e.uArrival,e.uDeparture].forEach(x=>bindSimpleTimeInput(x,e.uStatus,updateUnloadDuration));
    e.uModal.addEventListener("click",ev=>{if(ev.target===e.uModal)askCloseUnload()});

    e.photoClose.addEventListener("click",closePhoto);
    e.zoomIn.addEventListener("click",()=>applyZoom(state.photoScale+.25));
    e.zoomOut.addEventListener("click",()=>applyZoom(state.photoScale-.25));
    e.zoomFit.addEventListener("click",fitPhoto);
    e.zoomRange.addEventListener("input",()=>applyZoom(Number(e.zoomRange.value)/100));
    e.photoStage.addEventListener("wheel",ev=>{
      ev.preventDefault();applyZoom(state.photoScale+(ev.deltaY<0?.15:-.15))
    },{passive:false});
    e.photoModal.addEventListener("click",ev=>{if(ev.target===e.photoModal)closePhoto()});

    document.addEventListener("keydown",ev=>{
      if(ev.key!=="Escape")return;
      if(!e.cModal.hidden){ev.preventDefault();return askCloseContacts()}
      if(!e.photoModal.hidden)return closePhoto();
      if(!e.rModal.hidden)return askCloseRecord();
      if(!e.tModal.hidden)return askCloseTrouble();
      if(!e.uModal.hidden)return askCloseUnload();
      if(!e.companyModal.hidden)askCloseCompanyManager()
    });
    window.addEventListener("beforeunload",ev=>{
      const open=[[e.rModal,e.rForm],[e.tModal,e.tForm],[e.uModal,e.uForm],[e.companyModal,e.companyAddForm],[e.cModal,e.cForm.hidden?null:e.cForm]];
      if(!open.some(([modal,form])=>!modal.hidden&&form&&draftChanged(form)))return;
      ev.preventDefault();ev.returnValue=""
    })
  }
  async function init(){
    e.month.value=currentMonth();
    setMode("month");
    syncAccessMode();
    bind();
    switchTab("unload");
    await load()
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init,{once:true});else init();
})();

/* SOLID_FUEL_UNLOAD_LIST_QUICK_V4 */
/* SOLID_FUEL_APPROVED_PREVIEW_LAYOUT_R2 */
/* SOLID_FUEL_APPROVED_PREVIEW_LAYOUT_R3 */
/* SOLID_FUEL_APPROVED_PREVIEW_LAYOUT_R4 */
(function(){
  "use strict";
  if(window.__solidFuelUnloadListQuickV4) return;
  window.__solidFuelUnloadListQuickV4 = true;

  const DAY_MS = 86400000;
  const labels = {
    all: "\uC804\uCCB4",
    week: "\uC774\uBC88\uC8FC",
    prev: "<",
    today: "\uAE08\uC77C",
    next: ">",
    empty: "\uD574\uB2F9 \uAE30\uAC04 \uD558\uC5ED\uAE30\uB85D\uC774 \uC5C6\uC2B5\uB2C8\uB2E4."
  };

  const view = {
    mode: "day",
    anchor: localDateValue(new Date()),
    applying: false,
    observer: null
  };

  function localDateValue(date){
    const y = date.getFullYear();
    const m = String(date.getMonth()+1).padStart(2,"0");
    const d = String(date.getDate()).padStart(2,"0");
    return `${y}-${m}-${d}`;
  }

  function parseLocalDate(value){
    const match = String(value||"").trim().replace(/\./g,"-").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if(!match) return null;
    const date = new Date(Number(match[1]),Number(match[2])-1,Number(match[3]));
    return Number.isFinite(date.getTime()) ? date : null;
  }

  function addDays(value,amount){
    const date = parseLocalDate(value) || new Date();
    date.setDate(date.getDate()+Number(amount||0));
    return localDateValue(date);
  }

  function weekBounds(){
    const now = new Date();
    const mondayOffset = (now.getDay()+6)%7;
    const from = new Date(now);
    from.setDate(now.getDate()-mondayOffset);
    const to = new Date(from);
    to.setDate(from.getDate()+6);
    return {from:localDateValue(from),to:localDateValue(to)};
  }

  function text(node){
    return String(node?.textContent||"").replace(/\s+/g," ").trim();
  }

  /* SOLID_FUEL_LIST_RANGE_V1: 지금 보려는 날짜 범위. [전체]는 위에서 조회한 결과 그대로라 범위가 없다. */
  function wantedRange(){
    if(view.mode==="all") return null;
    return view.mode==="week" ? weekBounds() : {from:view.anchor,to:view.anchor};
  }

  function rangeStatus(){
    const range = wantedRange(), list = window.__solidFuelList;
    return range && list ? list.status(range.from,range.to) : "ready";
  }

  // 위 조회 결과에 없는 달이면 따로 불러온다. 이미 있으면 아무것도 하지 않는다.
  function requestRange(){
    const range = wantedRange(), list = window.__solidFuelList;
    if(range && list) list.ensure(range.from,range.to);
  }

  function emptyMessage(){
    const status = rangeStatus();
    if(status==="loading" || status==="needed") return "하역기록을 불러오는 중입니다.";
    if(status==="failed") return "하역기록을 불러오지 못했습니다. 날짜 단추를 다시 눌러 주세요.";
    if(view.mode==="all") return "조회 조건에 해당하는 하역시간 내역이 없습니다.";
    const when = view.mode==="week" ? "이번주" : String(view.anchor).slice(5).replace("-",".");
    return `${window.__solidFuelList?.filtered?.() ? "조회 조건에 맞는 " : ""}${when} 하역기록이 없습니다.`;
  }

  function findTabBar(){
    const navs = [...document.querySelectorAll("nav.tabs")];
    return navs.find(nav=>{
      return nav.querySelector('[data-tab="unload"]') && nav.querySelector('[data-tab="trouble"]');
    }) || null;
  }

  function findUnloadingTable(){
    const tables = [...document.querySelectorAll("table")];
    return tables.find(table=>{
      const heads = [...table.querySelectorAll("thead th")].map(text);
      return heads.some(v=>v.includes("\uB0A0\uC9DC")) &&
             heads.some(v=>v.includes("\uC785\uACE0")) &&
             heads.some(v=>v.includes("\uCD9C\uACE0")) &&
             heads.some(v=>v.includes("\uC18C\uC694")) &&
             heads.some(v=>v.includes("\uC5F0\uB8CC")) &&
             heads.some(v=>v.includes("Silo"));
    }) || null;
  }

  function getDateColumn(table){
    const heads = [...table.querySelectorAll("thead th")].map(text);
    return Math.max(0,heads.findIndex(v=>v.includes("\uB0A0\uC9DC")));
  }

  function rowDate(row,dateIndex){
    const value = text(row.cells?.[dateIndex]);
    const match = value.replace(/\./g,"-").match(/(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : "";
  }

  function inView(dateValue){
    if(view.mode==="all") return true;
    if(view.mode==="week"){
      const range = weekBounds();
      return !!dateValue && dateValue>=range.from && dateValue<=range.to;
    }
    return dateValue===view.anchor;
  }

  /* SOLID_FUEL_UNLOAD_MMDD_LABEL_R11_1 */
  function updateButtons(){
    const toolbar = document.getElementById("solidFuelUnloadListQuickV4");
    if(!toolbar) return;
    const dayButton = toolbar.querySelector('[data-unload-list-mode="day"]');
    if(dayButton){
      dayButton.textContent = String(view.anchor).slice(5).replace("-",".");
    }
    toolbar.querySelectorAll("[data-unload-list-mode]").forEach(button=>{
      const mode = button.dataset.unloadListMode;
      const active = mode==="all"
        ? view.mode==="all"
        : mode==="week"
          ? view.mode==="week"
          : mode==="day" && view.mode==="day";
      button.classList.toggle("is-active",active);
      button.setAttribute("aria-pressed",active ? "true" : "false");
    });
  }

  /* SOLID_FUEL_FILTERED_COUNT_FIX_R7 */
  /* SOLID_FUEL_FILTERED_COUNT_SCOPE_FIX_R9_1 */
  /* SOLID_FUEL_UNLOAD_TONNAGE_SUMMARY_R14 */
  function updateUnloadSummary(visible,totalTonnage,missing={count:0,tons:0}){
    const panel = document.getElementById("unloadPanel");
    const headerInfo = panel?.querySelector(".sheet-head > div");
    if(headerInfo){
      headerInfo.classList.add("solid-fuel-unload-summary-inline");
    }

    const status = document.getElementById("unloadStatusText");
    if(status && !["조회 중...", "조회 실패"].includes(status.textContent)){
      const range = rangeStatus();
      status.textContent = range==="ready" ? `${visible}건 조회 완료` : range==="failed" ? "불러오지 못함" : "불러오는 중";
    }

    const head = panel?.querySelector(".sheet-head");
    if(!head) return;

    let summary = document.getElementById("solidFuelUnloadTonnageSummary");
    if(!summary){
      summary = document.createElement("div");
      summary.id = "solidFuelUnloadTonnageSummary";
      summary.className = "solid-fuel-unload-tonnage-summary";
      summary.setAttribute("aria-label","현재 하역 총 입고량");

      const label = document.createElement("span");
      label.textContent = "총 입고량";

      const value = document.createElement("strong");
      value.className = "solid-fuel-unload-tonnage-summary__value";

      summary.appendChild(label);
      summary.appendChild(value);

      const keepNote = head.querySelector(":scope > small");
      if(keepNote){
        head.insertBefore(summary,keepNote);
      }else{
        head.appendChild(summary);
      }
    }

    const value = summary.querySelector(".solid-fuel-unload-tonnage-summary__value");
    if(value){
      const safeTonnage = Number.isFinite(totalTonnage) ? totalTonnage : 0;
      value.textContent = `${safeTonnage.toLocaleString("ko-KR",{
        minimumFractionDigits:2,
        maximumFractionDigits:2
      })} t`;
    }

    /* SOLID_FUEL_MISSING_DEPARTURE_V1: 마감 입고량에서 빠지는 차가 있으면 총 입고량 앞에 알린다. */
    let warning = document.getElementById("solidFuelMissingDeparture");
    if(!warning && missing.count){
      warning = document.createElement("span");
      warning.id = "solidFuelMissingDeparture";
      warning.className = "sf-missing-departure-note";
      summary.before(warning);
    }
    if(warning){
      warning.hidden = !missing.count;
      head.classList.toggle("has-missing-departure",Boolean(missing.count));
      warning.textContent = missing.count
        ? `출고 시각 없음 ${missing.count}대 · ${missing.tons.toLocaleString("ko-KR",{minimumFractionDigits:2,maximumFractionDigits:2})} t · 마감에서 빠짐`
        : "";
    }
  }

  /* SOLID_FUEL_FILTERED_COUNT_VISIBLE_SCOPE_FIX_R10 */
  function applyFilter(){
    if(view.applying) return;
    const table = findUnloadingTable();
    const body = table?.tBodies?.[0];
    if(!table || !body) return;

    view.applying = true;
    let visible = 0;
    let totalTonnage = 0;
    const missing = {count:0,tons:0};
    try{
      // SOLID_FUEL_UNLOAD_LIST_QUICK_FREEZE_FIX_R2
      // MutationObserver watches tbody childList. If the synthetic empty row
      // is removed and appended on every pass, that mutation retriggers the
      // observer forever. Keep the row stable unless visibility really changes.
      let empty = body.querySelector("tr.solid-fuel-inline-empty-row");
      const dateIndex = getDateColumn(table);
      const receiptIndex = [...table.querySelectorAll("thead th")].findIndex(
        th=>String(th.textContent||"").trim()==="입고량"
      );
      /* SOLID_FUEL_VISIBLE_SEQUENCE_R1 */
      const noIndex = [...table.querySelectorAll("thead th")].findIndex(
        th=>/^No\.?$/i.test(String(th.textContent||"").trim())
      );
      const rows = [...body.rows].filter(
        row=>!row.classList.contains("solid-fuel-inline-empty-row") && row.cells.length > 1
      );

      rows.forEach(row=>{
        const dateValue = rowDate(row,dateIndex);
        // 날짜 단추 때문에 따로 불러온 줄은 [전체](위 조회 결과)에 섞지 않는다.
        const show = row.dataset.extra==="1" && view.mode==="all" ? false : dateValue ? inView(dateValue) : true;
        row.hidden = !show;
        if(show){
          visible++;
          if(row.dataset.missingDeparture){
            missing.count++;
            missing.tons += Number(row.dataset.missingDeparture) || 0;
          }
          /* SOLID_FUEL_VISIBLE_SEQUENCE_ASSIGN_R1 */
          const noCellIndex = noIndex >= 0 ? noIndex : 0;
          if(row.cells?.[noCellIndex]){
            row.cells[noCellIndex].textContent = String(visible);
          }
          if(receiptIndex>=0){
            const raw = String(row.cells?.[receiptIndex]?.textContent||"").replace(/,/g,"");
            const match = raw.match(/-?\d+(?:\.\d+)?/);
            const ton = match ? Number(match[0]) : NaN;
            if(Number.isFinite(ton)){
              totalTonnage += ton;
            }
          }
        }
      });

      if(visible===0 && rows.length){
        if(!empty){
          empty = document.createElement("tr");
          empty.className = "solid-fuel-inline-empty-row";
          const cell = document.createElement("td");
          cell.colSpan = Math.max(1,table.querySelectorAll("thead th").length);
          empty.appendChild(cell);
          empty.cells[0].textContent = emptyMessage();
          body.appendChild(empty);
        }else{
          empty.cells[0].textContent = emptyMessage();
        }
      }else if(empty){
        empty.remove();
      }
      // 불러온 줄이 하나도 없을 때의 안내도 지금 보는 날짜에 맞춘다(조회 실패 안내는 그대로 둔다).
      const nativeEmpty = body.querySelector('tr[data-list-empty] > td');
      if(nativeEmpty) nativeEmpty.textContent = emptyMessage();
    } finally {
      view.applying = false;
    }
    updateButtons();
    updateUnloadSummary(visible,totalTonnage,missing);
  }

  function makeButton(label,attrs={}){
    const button = document.createElement("button");
    button.type = "button";
    button.className = "query-mode__button";
    button.textContent = label;
    Object.entries(attrs).forEach(([key,value])=>button.setAttribute(key,value));
    return button;
  }

  function installToolbar(){
    if(document.getElementById("solidFuelUnloadListQuickV4")) return;
    const tabs = findTabBar();
    if(!tabs || !tabs.parentNode) return;

    const row = document.createElement("div");
    row.className = "solid-fuel-inline-tabs-row";
    row.id = "solidFuelUnloadBookmarkRailR2";

    tabs.parentNode.insertBefore(row,tabs);
    row.appendChild(tabs);

    const quick = document.createElement("div");
    quick.className = "solid-fuel-inline-quick solid-fuel-inline-quick--above";
    quick.id = "solidFuelUnloadListQuickV4";
    quick.setAttribute("role","group");
    quick.setAttribute("aria-label","unloading list period");

    quick.appendChild(makeButton(labels.all,{"data-unload-list-mode":"all"}));
    quick.appendChild(makeButton(labels.week,{"data-unload-list-mode":"week"}));
    quick.appendChild(makeButton(labels.prev,{"data-unload-list-shift":"-1","aria-label":"previous day"}));
    quick.appendChild(makeButton(String(view.anchor).slice(5).replace("-","."),{"data-unload-list-mode":"day"}));
    quick.appendChild(makeButton(labels.next,{"data-unload-list-shift":"1","aria-label":"next day"}));
    const unloadPanel = document.getElementById("unloadPanel");
    if(unloadPanel){
      const head = unloadPanel.querySelector(".sheet-head");
      if(head){
        head.insertAdjacentElement("afterbegin",quick);
      }else{
        unloadPanel.insertAdjacentElement("afterbegin",quick);
      }
    }else{
      row.appendChild(quick);
    }

    quick.addEventListener("click",event=>{
      const button = event.target.closest("button");
      if(!button) return;

      if(button.dataset.unloadListShift){
        view.anchor = addDays(view.anchor,Number(button.dataset.unloadListShift));
        view.mode = "day";
        applyFilter();
        requestRange();
        return;
      }

      const mode = button.dataset.unloadListMode;
      if(mode==="all"){
        view.mode = "all";
      }else if(mode==="week"){
        view.mode = "week";
      }else if(mode==="day"){
        view.mode = "day";
      }
      applyFilter();
      requestRange();
    });

    // [조회]를 누르면 조회한 결과를 모두 보여 주고, [초기화]는 처음처럼 오늘로 돌아간다.
    document.getElementById("filterForm")?.addEventListener("submit",()=>{
      view.mode = "all";
      updateButtons();
    });
    document.getElementById("resetBtn")?.addEventListener("click",()=>{
      view.mode = "day";
      view.anchor = localDateValue(new Date());
      updateButtons();
    });
    document.addEventListener("solid-fuel:loaded",()=>{
      applyFilter();
      requestRange();
    });
    // 방금 저장한 차가 지금 목록에 없으면 그 날짜로 옮긴다.
    document.addEventListener("solid-fuel:show-date",event=>{
      const date = event.detail?.date;
      if(!parseLocalDate(date)) return;
      const list = window.__solidFuelList;
      const shown = view.mode==="all" ? list?.covers(date,date) : inView(date);
      if(!shown){
        view.mode = "day";
        view.anchor = date;
      }
      applyFilter();
      requestRange();
    });

    const table = findUnloadingTable();
    const body = table?.tBodies?.[0];
    if(body && window.MutationObserver){
      view.observer = new MutationObserver(()=>applyFilter());
      view.observer.observe(body,{childList:true,subtree:false});
    }

    applyFilter();
  }

  function boot(){
    installToolbar();
    applyFilter();
  }

  if(document.readyState==="loading"){
    document.addEventListener("DOMContentLoaded",boot,{once:true});
  }else{
    boot();
  }
})();
