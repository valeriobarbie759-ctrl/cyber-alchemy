/* All records stay in the sample. Filtering only happens at export boundaries. */
(() => {
  const plainMention = value => {
    const row = typeof value === "string" ? {text:value} : value;
    if (!row || row.images?.length || Object.keys(row.emojiMap || {}).length) return false;
    const body = String(row.text||"").replace(/[\u200b\ufeff]/g,"").trim()
      .replace(/^回复\s*@[^：:\n]+[：:]\s*(?=@)/u,"");
    if (row.mentionOnly != null) return row.mentionOnly;
    return /^@[\p{L}\p{N}\p{M}_.\-·]+(?:\s*@[\p{L}\p{N}\p{M}_.\-·]+)*$/u.test(body);
  };
  function key(c) {
    if (c.siteId) return "id:"+c.siteId;
    const time=/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(c.time)?c.time:"";
    return JSON.stringify([!!c.isReply,c.parentKey||"",c.user,c.replyTo||"",c.text,time,c.images||[],c.occurrence||0]);
  }
  // Keep previously seen reply pages next to the correct parent.
  function order(map) {
    const roots=[], groups=new Map(), orphans=[];
    for(const [k,row] of map) {
      if(!row.isReply) roots.push(k);
      else if(row.parentKey && map.has(row.parentKey)) {
        if(!groups.has(row.parentKey)) groups.set(row.parentKey,[]);
        groups.get(row.parentKey).push(k);
      } else orphans.push(k);
    }
    return roots.flatMap(k=>[k,...(groups.get(k)||[])]).concat(orphans);
  }
  function prepare(rows) {
    let parent="";
    const seen=new Map();
    for (const row of rows) {
      if(row.isReply && !row.parentKey) row.parentKey=parent;
      const base=key(row);
      row.occurrence=seen.get(base)||0;
      seen.set(base,row.occurrence+1);
      if(!row.isReply) parent=key(row);
    }
    return rows;
  }
  function merge(map,rows) {
    let changed=false;
    for(const row of prepare(rows)) {
      const id=key(row), old=map.get(id);
      if(!row.isReply){
        row.expected=row.expected||old?.expected||0;
        row.pageCount=row.pageCount||old?.pageCount||0;
        row.readPages={...old?.readPages};
        if(row.activePage && row.visibleReplies)row.readPages[row.activePage]=row.visibleReplies;
        if(row.expected!==old?.expected||row.folded!==old?.folded||row.activePage!==old?.activePage)changed=true;
      }
      if(!old || old.domId!==row.domId || old.text!==row.text || old.likes!==row.likes) changed=true;
      map.set(id,row);
    }
    return changed;
  }
  function audit(map){
    const totals=new Map(),gaps=[];
    for(const row of map.values())if(row.isReply && row.parentKey)
      totals.set(row.parentKey,(totals.get(row.parentKey)||0)+1);
    let floor=0,known=0,missing=0;
    for(const [id,row] of map){
      if(row.isReply)continue;
      floor++;
      const have=totals.get(id)||0, expected=row.expected||0;
      const pages=[];
      for(let i=1;i<=Math.min(row.pageCount||0,10000);i++)
        if(!row.readPages?.[i])pages.push(i);
      if(expected)known++;
      if(expected ? have>=expected : !row.folded && !pages.length)continue;
      missing+=Math.max(0,expected-have);
      gaps.push({id,domId:row.domId,user:row.user,floor,have,expected,pages});
    }
    return {gaps,known,missing};
  }
  globalThis.SBRows={plainMention,key,order,merge,audit};
})();
