/* Same input contract as the uploaded workbook's search macro: named daily XLSX, A5:B28. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GSSmpExcelImport = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const READER_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
  const validDate = value => typeof value === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value+'T00:00:00Z')) && new Date(value+'T00:00:00Z').toISOString().slice(0,10) === value;
  const numeric = value => {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value !== 'string' || !value.trim()) return null;
    const text = value.trim().replace(/,/g,'');
    return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) && Number.isFinite(Number(text)) ? Number(text) : null;
  };
  function fileNameForDate(date) {
    if (!validDate(date)) throw new Error('검색 날짜를 확인해 주세요.');
    return '계통한계가격_'+date.replace(/-/g,'')+'_육지.xlsx';
  }
  function fileDate(name) {
    const match = String(name||'').normalize('NFC').match(/^계통한계가격_(20\d{6})_육지(?:\s*\(\d+\))?\.xlsx$/i);
    if (!match) throw new Error('날짜별 계통한계가격_YYYYMMDD_육지.xlsx 파일을 선택해 주세요.');
    const date = match[1].slice(0,4)+'-'+match[1].slice(4,6)+'-'+match[1].slice(6);
    if (!validDate(date)) throw new Error('파일 이름의 날짜가 올바르지 않습니다.');
    return date;
  }
  function parseWorkbook(book, name, targetDate, today) {
    if (fileDate(name) !== targetDate || !validDate(targetDate) || !validDate(today)) throw new Error('선택한 날짜와 엑셀 파일 날짜가 다릅니다.');
    const sheet = book?.Sheets?.['계통한계가격'];
    if (!sheet) throw new Error('계통한계가격 시트가 없습니다. 계산용 xlsm 대신 날짜별 SMP xlsx 파일을 선택해 주세요.');
    const hourly = [];
    for (let hour = 1; hour <= 24; hour++) {
      const row = hour + 4, label = sheet['A'+row]?.v;
      const match = String(label ?? '').replace(/\s+/g,'').match(/^(\d{1,2})(?:시|h)?$/i);
      if (!match || Number(match[1]) !== hour) throw new Error('A5:A28의 시간 순서를 확인해 주세요. 1~24시가 순서대로 있어야 합니다.');
      const price = numeric(sheet['B'+row]?.v);
      if (price === null) throw new Error(hour+'시 SMP가 비어 있거나 숫자가 아닙니다.');
      hourly.push(price);
    }
    const maximum = Math.max(...hourly), minimum = Math.min(...hourly);
    let weightedAverage = null;
    for (let row = 29; row <= 35; row++) {
      const label = String(sheet['A'+row]?.v ?? '').replace(/\s+/g,'');
      const value = numeric(sheet['B'+row]?.v);
      if (label === '최대' && value !== null && Math.abs(value-maximum)>0.011) throw new Error('최대 SMP와 시간별 값이 일치하지 않습니다.');
      if (label === '최소' && value !== null && Math.abs(value-minimum)>0.011) throw new Error('최소 SMP와 시간별 값이 일치하지 않습니다.');
      if (label === '가중평균') weightedAverage = value;
    }
    if (weightedAverage !== null && (weightedAverage<minimum-0.011 || weightedAverage>maximum+0.011)) throw new Error('엑셀의 가중평균 범위를 확인해 주세요.');
    const pending = targetDate >= today && hourly.every(value=>value===0);
    const item = {targetDate,sourceDate:targetDate,state:pending?'unpublished':'available',availableHours:pending?0:24,
      hourly:pending?Array(24).fill(null):hourly,maximum:pending?null:maximum,minimum:pending?null:minimum,weightedAverage:pending?null:weightedAverage};
    return {ok:true,date:targetDate,region:'land',regionLabel:'육지',unit:'원/kWh',source:'날짜별 SMP 엑셀',sourceKind:'excel',
      sourceFile:name,sourceRange:'계통한계가격!A5:B28',item,days:[item],
      message:pending?'엑셀의 전 시간대가 0입니다. 공개 여부 확인 전 감발 계산을 보류합니다.':''};
  }
  async function findFile(folder, date) {
    const name = fileNameForDate(date);
    try { return await (await folder.getFileHandle(name)).getFile(); }
    catch (error) {
      if (error?.name !== 'NotFoundError') throw error;
    }
    // Accept either the actual price folder or its parent, just as wkThis.Path in the macro.
    try { const child = await folder.getDirectoryHandle('계통한계가격'); return await (await child.getFileHandle(name)).getFile(); }
    catch (error) {
      if (error?.name === 'NotFoundError') throw new Error(name+' 파일을 찾지 못했습니다. 해당 날짜 파일이 있는 폴더를 연결하거나 파일을 선택해 주세요.');
      throw error;
    }
  }
  let readerPromise = null;
  function ensureReader(host) {
    if (typeof host.XLSX?.read === 'function') return Promise.resolve(host.XLSX);
    if (readerPromise) return readerPromise;
    readerPromise = new Promise((resolve,reject) => {
      let script = [...host.document.scripts].find(node=>node.src===READER_URL);
      const owned = !script;
      if (!script) { script=host.document.createElement('script');script.src=READER_URL;script.async=true; }
      const finish = error => {host.clearTimeout(timer);script.removeEventListener('load',loaded);script.removeEventListener('error',failed);
        if (error) { if(owned)script.remove();readerPromise=null;reject(error); } else resolve(host.XLSX);};
      const loaded = () => finish(typeof host.XLSX?.read === 'function'?null:new Error('엑셀 읽기 기능을 준비하지 못했습니다.'));
      const failed = () => finish(new Error('엑셀 읽기 기능을 불러오지 못했습니다. 다시 검색해 주세요.'));
      const timer = host.setTimeout(failed,15000);
      script.addEventListener('load',loaded,{once:true});script.addEventListener('error',failed,{once:true});
      if(owned)host.document.head.appendChild(script);
    });
    return readerPromise;
  }
  async function readFile(file, date, host) {
    if (fileDate(file?.name) !== date) throw new Error('선택한 날짜와 엑셀 파일 날짜가 다릅니다.');
    if (!file.size || file.size>10*1024*1024) throw new Error('엑셀 파일 크기를 확인해 주세요. 10MB 이하 파일을 사용할 수 있습니다.');
    const reader = await ensureReader(host);
    let book;
    try { book=reader.read(await file.arrayBuffer(),{type:'array',sheets:'계통한계가격',sheetRows:36,cellFormula:false,cellHTML:false,cellDates:false,cellText:false}); }
    catch (_) { throw new Error('엑셀 파일을 읽지 못했습니다. 날짜별 SMP xlsx 파일인지 확인해 주세요.'); }
    const result=parseWorkbook(book,file.name,date,new Date(Date.now()+9*3600000).toISOString().slice(0,10));
    result.collectedAt=new Date().toISOString();
    return result;
  }
  return {validDate,numeric,fileNameForDate,fileDate,parseWorkbook,findFile,ensureReader,readFile};
});
