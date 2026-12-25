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
    return JSON.stringify([!!c.isReply,c.parentKey||"",c.user,c.replyTo||"",c.text,time,c.biliTextKey && c.text ? [] : c.images||[],c.occurrence||0]);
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
  function* prepare(rows,map) {
    const mounted=new Map();
    if(rows.some(row=>row.dyNode)){
      for(const entry of map)if(entry[1].dyNode)mounted.set(entry[1].dyNode,entry);
    }
    const used=new Set();
    let parent="";
    const seen=new Map();
    for (const row of rows) {
      if(row.isReply && !row.parentKey) row.parentKey=parent;
      const base=key(row);
      row.occurrence=seen.get(base)||0;
      seen.set(base,row.occurrence+1);
      let id=key(row);
      // A lazy-loaded image, expanded subtree or refreshed controls may change the
      // text key. Only reuse a live node within its original thread and author.
      const prior=row.dyNode && mounted.get(row.dyNode);
      if(prior && !row.siteId && prior[0]!==id && !used.has(prior[0])){
        const [previous,old]=prior;
        if(!old.siteId && old.user===row.user && !!old.isReply===!!row.isReply &&
           old.parentKey===row.parentKey && (old.text===row.text || (old.time && old.time===row.time))){
          id=previous;
          if(!row.images?.length && old.images?.length)row.images=old.images;
        }
      }
      if(row.dyNode){
        if(used.has(id) && !row.siteId){
          do {row.occurrence++;id=key(row);}while(used.has(id)||map.has(id));
        }
        used.add(id);
      }
      if(!row.isReply) parent=id;
      yield [id,row];
    }
  }
  function merge(map,rows) {
    let changed=false;
    for(const [id,row] of prepare(rows,map)) {
      const old=map.get(id);
      // B 站正文先出现，配图可能在后续滚动中才加载，离屏后也可能卸载。
      if(row.biliTextKey && !row.images?.length && old?.images?.length)row.images=old.images;
      if(old && JSON.stringify(old.images)!==JSON.stringify(row.images))changed=true;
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
  // Keep the parent context even when its own text is filtered out.
  function context(map,row){
    if(!row.isReply)return {};
    const parent=map.get(row.parentKey);
    if(!parent||parent.isReply)return {rootMissing:true,rootLabel:"未读到原主评"};
    const hidden=plainMention(parent);
    const label=hidden?"原主评已过滤":(parent.user||"匿名")+" · "+(parent.text||"图片").replace(/\s+/g," ").slice(0,48);
    const ref=parent.siteId?"id:"+parent.siteId:JSON.stringify([
      parent.user,hidden?"":(parent.text||"").slice(0,180),
      /^\d{4}[-/]/.test(parent.time)?parent.time:"",parent.occurrence||0
    ]);
    return {threadRef:ref,rootLabel:label,rootMissing:hidden};
  }
  globalThis.SBRows={plainMention,key,order,merge,audit,context};
})();
