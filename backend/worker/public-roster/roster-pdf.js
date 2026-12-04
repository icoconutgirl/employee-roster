function rosterPdf(pages,portrait=false){
  const [pageWidth,pageHeight]=portrait?[595,842]:[842,595];
  const encode=new TextEncoder();
  const chunks=[];
  const offsets=[0];
  let length=0;
  const append=value=>{
    const bytes=typeof value==='string'?encode.encode(value):value;
    chunks.push(bytes);
    length+=bytes.length;
  };
  const object=(id,body,stream)=>{
    offsets[id]=length;
    append(id+' 0 obj\n'+body);
    if(stream){append('\nstream\n');append(stream);append('\nendstream');}
    append('\nendobj\n');
  };
  append('%PDF-1.4\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  object(2,'<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,index)=>(3+index*3)+' 0 R').join(' ')+'] >>');
  for(const [index,{image,width,height}] of pages.entries()){
    const id=3+index*3;
    const content=encode.encode('q '+pageWidth+' 0 0 '+pageHeight+' 0 0 cm /Roster Do Q');
    object(id,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+pageWidth+' '+pageHeight+'] /Resources << /XObject << /Roster '+(id+1)+' 0 R >> >> /Contents '+(id+2)+' 0 R >>');
    object(id+1,'<< /Type /XObject /Subtype /Image /Width '+width+' /Height '+height+
      ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+image.length+' >>',image);
    object(id+2,'<< /Length '+content.length+' >>',content);
  }
  const xref=length;
  append('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
  for(const offset of offsets.slice(1))append(String(offset).padStart(10,'0')+' 00000 n \n');
  append('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
  return new Blob(chunks,{type:'application/pdf'});
}

function drawRoster(title,label,dates,people,shifts,off,format){
  const canvas=document.createElement('canvas');
  const ctx=canvas.getContext('2d');
  const left=24,nameWidth=145,dayWidth=(794-nameWidth)/7;
  const pages=[];
  let y;
  const text=(value,x,baseline,font='11px sans-serif',color='#17243a',maxWidth=842)=>{
    ctx.font=font;
    ctx.fillStyle=color;
    ctx.fillText(value,x,baseline,maxWidth);
  };
  const drawTag=(label,color,x,top,width,height)=>{
    ctx.fillStyle=color.background;
    ctx.beginPath();
    ctx.roundRect(x,top,width,height,4);
    ctx.fill();
    ctx.fillStyle=color.accent;
    ctx.fillRect(x+1,top+3,2,height-6);
    const off=color===rosterColors.off;
    const middle=x+width/2;
    const baseline=top+height/2+3;
    if(off){
      ctx.font='9px sans-serif';
      const iconX=middle-(ctx.measureText(label).width+13)/2;
      ctx.save();
      ctx.translate(iconX,top+(height-10)/2);
      ctx.scale(10/24,10/24);
      ctx.strokeStyle=color.text;
      ctx.lineWidth=2;
      ctx.stroke(new Path2D(rosterOffPath));
      ctx.restore();
    }
    text(label,middle+(off?7:0),baseline,'9px sans-serif',color.text,width-10-(off?13:0));
  };
  const startPage=(height)=>{
    ctx.fillStyle='#fff';
    ctx.fillRect(0,0,842,height);
    ctx.textAlign='left';
    text(title,left,43,'bold 23px sans-serif');
    text(label,left,64);
    ctx.textAlign='center';
    ctx.fillStyle='#e7efff';
    ctx.fillRect(left,82,794,40);
    ctx.textAlign='center';
    text('Employee name',left+nameWidth/2,106,'bold 11px sans-serif');
    rosterWeekdays.forEach((day,index)=>{
      const x=left+nameWidth+index*dayWidth+dayWidth/2;
      text(day,x,98,'bold 10px sans-serif');
      text(rosterDate.format(utcDate(dates[index])),x,113,'10px sans-serif');
    });
    y=122;
  };
  const finishPage=()=>{
    text('Page '+(pages.length+1),775,575,'10px sans-serif','#526078');
    const jpeg=atob(canvas.toDataURL('image/jpeg',0.96).split(',')[1]);
    pages.push({image:Uint8Array.from(jpeg,char=>char.charCodeAt(0)),width:canvas.width,height:canvas.height});
  };
  ctx.font='bold 11px sans-serif';
  const rows=people.map(person=>{
    const lines=[''];
    for(const char of person.name){
      const last=lines.length-1;
      if(ctx.measureText(lines[last]+char).width>nameWidth-16)lines.push(char);
      else lines[last]+=char;
    }
    return {person,lines,height:Math.max(30,lines.length*14+12)};
  });
  const image=format==='jpeg';
  const height=image?146+rows.reduce((total,row)=>total+row.height,0):595;
  const scale=Math.min(2,8192/height);
  canvas.width=Math.ceil(842*scale);
  canvas.height=Math.ceil(height*scale);
  ctx.scale(scale,scale);
  startPage(height);
  for(const {person,lines,height:rowHeight} of rows){
    if(!image&&y+rowHeight>550){finishPage();startPage(height);}
    ctx.fillStyle='#f7f9fd';
    ctx.fillRect(left,y,794,rowHeight-1);
    lines.forEach((line,index)=>text(line,left+nameWidth/2,y+17+index*14,'bold 11px sans-serif'));
    dates.forEach((date,index)=>{
      const key=person.id+'/'+date;
      const shift=shifts.get(key);
      const absence=off.get(key);
      const x=left+nameWidth+index*dayWidth;
      const color=rosterColor(shift,absence);
      const label=absence?absence.label:shift?rosterHours(shift):'—';
      if(color)drawTag(label,color,x+4,y+(rowHeight-22)/2,dayWidth-8,22);
      else text(label,x+dayWidth/2,y+rowHeight/2+3,'9px sans-serif','#17243a',dayWidth-14);
    });
    y+=rowHeight;
  }
  if(image)return canvas.toDataURL('image/jpeg',0.96);
  finishPage();
  return pages;
}

function drawPortraitRoster(title,label,dates,people,shifts,off,pageNumber){
  const canvas=document.createElement('canvas');
  canvas.width=1190;
  canvas.height=1684;
  const ctx=canvas.getContext('2d');
  ctx.scale(2,2);
  const ink='#17243a';
  const text=(value,x,y,font,color=ink,maxWidth=560)=>{
    ctx.font=font;
    ctx.fillStyle=color;
    ctx.fillText(value,x,y,maxWidth);
  };
  ctx.fillStyle='#fff';
  ctx.fillRect(0,0,595,842);
  ctx.textAlign='center';
  text(title,297.5,48,'bold 32px sans-serif');
  text(label,297.5,76,'19px sans-serif','#475569');
  const margin=12,gutter=12,cardWidth=(595-2*margin-gutter)/2;
  const headerHeight=48,rowHeight=43,cardHeight=headerHeight+dates.length*rowHeight;
  people.forEach((person,index)=>{
    const x=margin+(index%2)*(cardWidth+gutter);
    const top=100+Math.floor(index/2)*(cardHeight+gutter);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x,top,cardWidth,cardHeight,10);
    ctx.clip();
    ctx.fillStyle='#eaf1fd';
    ctx.fillRect(x,top,cardWidth,headerHeight);
    ctx.textAlign='center';
    text(person.name,x+cardWidth/2,top+32,'bold 23px sans-serif',ink,cardWidth-16);
    dates.forEach((day,index)=>{
      const y=top+headerHeight+index*rowHeight;
      const key=person.id+'/'+day;
      const shift=shifts.get(key),absence=off.get(key);
      const color=rosterColor(shift,absence);
      const value=absence?.label??(shift?rosterHours(shift):'—');
      ctx.fillStyle='#d7e0ee';
      ctx.fillRect(x,y,cardWidth,1);
      ctx.textAlign='left';
      const weekday=rosterWeekdays[(utcDate(day).getUTCDay()+6)%7].slice(0,3);
      text(weekday+', '+rosterDate.format(utcDate(day)),x+9,y+27,'bold 15px sans-serif',ink,91);
      const tagX=x+105,tagWidth=cardWidth-111;
      const weeklyOff=absence===rosterColors.off;
      if(color){
        ctx.fillStyle=color.background;
        ctx.beginPath();
        ctx.roundRect(tagX,y+6,tagWidth,31,8);
        ctx.fill();
      }
      if(weeklyOff){
        ctx.save();
        ctx.translate(tagX+12,y+13);
        ctx.scale(.67,.67);
        ctx.strokeStyle=color.text;
        ctx.lineWidth=2;
        ctx.stroke(new Path2D(rosterOffPath));
        ctx.restore();
      }
      ctx.textAlign='center';
      text(value,tagX+tagWidth/2+(weeklyOff?10:0),y+27,'bold 17px sans-serif',color?.text??ink,tagWidth-(weeklyOff?40:12));
    });
    ctx.restore();
    ctx.beginPath();
    ctx.roundRect(x,top,cardWidth,cardHeight,10);
    ctx.strokeStyle='#d7e0ee';
    ctx.stroke();
  });
  ctx.textAlign='right';
  text('Page '+pageNumber,583,826,'14px sans-serif','#475569');
  return canvas.toDataURL('image/jpeg',0.96);
}

function rosterJpegBytes(source){
  if(source==='data:,')throw new Error('The roster image is too large. Download the PDF instead.');
  return Uint8Array.from(atob(source.split(',')[1]),char=>char.charCodeAt(0));
}

async function downloadRoster({period,title='Employee Roster',label,dates,people,shifts,off,month},format){
  const portraitRequested=format.startsWith('portrait-');
  const portrait=portraitRequested&&people.length<=4;
  if(portraitRequested)format=format.slice('portrait-'.length);
  const render=(range,heading)=>drawRoster(title,heading,range,people,shifts,off,format);
  let sections;
  if(portrait){
    const ranges=month?dates.filter((_,index)=>index%7===0).map((_,index)=>
      dates.slice(index*7,index*7+7).filter(day=>day.startsWith(month))):[dates];
    sections=ranges.map((range,index)=>
      drawPortraitRoster(title,month?rosterWeekLabel.formatRange(utcDate(range[0]),utcDate(range.at(-1))):label,
        range,people,shifts,off,index+1));
  }else if(month){
    shifts=new Map([...shifts].filter(([key])=>key.split('/')[1].startsWith(month)));
    off=new Map([...off].filter(([key])=>key.split('/')[1].startsWith(month)));
    sections=dates.filter((_,index)=>index%7===0).map((week,index)=>
      render(dates.slice(index*7,index*7+7),label+' · '+rosterWeekRange(week)));
  }else{
    sections=[render(dates,label)];
  }
  const filename='employee-roster-'+period+(portrait?'-portrait':'')+'.'+format;
  if(format==='jpeg'){
    const source=sections.length>1?await combineRosterImages(sections):sections[0];
    const bytes=rosterJpegBytes(source);
    showRosterExport(new File([bytes],filename,{type:'image/jpeg'}));
    return;
  }
  const pages=portrait?sections.map(source=>({image:rosterJpegBytes(source),width:1190,height:1684})):sections.flat();
  const file=new File([rosterPdf(pages,portrait)],filename,{type:'application/pdf'});
  showRosterExport(file,new Blob([pages[0].image],{type:'image/jpeg'}),pages.length);
}

function showRosterExport(file,preview=file,pageCount=1){
  const pdf=file.type==='application/pdf';
  const format=pdf?'PDF':'JPEG';
  const title=pdf?'Save roster PDF':'Save roster image';
  const icon=path=>'<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+path+'"/></svg>';
  const dialog=document.createElement('dialog');
  dialog.className='roster-save-dialog';
  dialog.setAttribute('aria-labelledby','roster-save-title');
  dialog.innerHTML='<header><h2 id="roster-save-title">'+title+'</h2>'+
    '<form method="dialog"><button class="roster-save-close" type="submit" aria-label="Close" title="Close">'+
    icon('m6 6 12 12M18 6 6 18')+'</button></form></header>'+
    '<div class="roster-save-actions"><a download><span class="roster-save-icon">'+
    icon('M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4')+'</span>Download '+format+'</a>'+
    '<button class="roster-save-share" type="button" hidden><span class="roster-save-icon">'+
    icon('M12 15V3m-4 4 4-4 4 4M7 10H5v11h14V10h-2')+'</span>Share '+(pdf?'PDF':'image')+'</button></div>'+
    '<p class="roster-save-status" role="status"></p>'+
    (pageCount>1?'<p class="roster-save-caption">Preview of page 1 of '+pageCount+'</p>':'')+
    '<img alt="Employee roster export preview">';
  const url=URL.createObjectURL(file);
  const previewUrl=preview===file?url:URL.createObjectURL(preview);
  const link=dialog.querySelector('a');
  link.href=url;
  link.download=file.name;
  dialog.querySelector('img').src=previewUrl;
  const share=dialog.querySelector('.roster-save-share');
  const payload={files:[file]};
  if(navigator.share&&navigator.canShare?.(payload)){
    share.hidden=false;
    share.onclick=async()=>{
      try{
        await navigator.share(payload);
      }catch(error){
        if(error.name!=='AbortError')dialog.querySelector('[role=status]').textContent='Could not open sharing. Use Download '+format+' to save the file.';
      }
    };
  }
  dialog.addEventListener('close',()=>{
    dialog.remove();
    if(previewUrl!==url)URL.revokeObjectURL(previewUrl);
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  },{once:true});
  (document.querySelector('#stockroom-roster .shift-roster') ?? document.body).append(dialog);
  dialog.showModal();
  link.focus();
}

async function combineRosterImages(sections){
  const images=await Promise.all(sections.map(async source=>{
    if(source==='data:,')throw new Error('The roster image is too large. Download the PDF instead.');
    const image=new Image();
    image.src=source;
    await image.decode();
    return image;
  }));
  const width=Math.max(...images.map(image=>image.width));
  const height=images.reduce((total,image)=>total+image.height,0);
  const scale=Math.min(1,8192/height);
  const canvas=document.createElement('canvas');
  canvas.width=Math.ceil(width*scale);
  canvas.height=Math.ceil(height*scale);
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  let y=0;
  for(const image of images){
    ctx.drawImage(image,0,y*scale,image.width*scale,image.height*scale);
    y+=image.height;
  }
  return canvas.toDataURL('image/jpeg',0.96);
}
