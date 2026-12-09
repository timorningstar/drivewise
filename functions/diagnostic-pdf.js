const {PDFDocument,PDFString,StandardFonts,rgb}=require('pdf-lib');
const {Worker}=require('node:worker_threads');
const path=require('node:path');
const fail=message=>{throw Object.assign(Error(message),{statusCode:400});};
const safe=value=>String(value??'').normalize('NFKC').replace(/[\u2010-\u2015]/g,'-').replace(/[\u2018\u2019]/g,"'").replace(/[\u201c\u201d]/g,'"').replace(/[^\x20-\x7e\n\r\t\u00a0-\u00ff]/g,'?');
async function diagnosticForm(repair,{url='',key='',values={}}={}){
 const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica),bold=await doc.embedFont(StandardFonts.HelveticaBold),page=doc.addPage([612,792]),form=doc.getForm(),navy=rgb(.09,.19,.28);
 const text=(value,x,y,size=10,weight=font)=>page.drawText(safe(value),{x,y,size,font:weight,color:navy,lineHeight:12});
 text('DOWNTOWN MINISTRIES',40,752,10,bold);text('DriveWise diagnostic results',40,725,21,bold);
 const wrap=(value,width,maxLines)=>{const words=safe(value).replace(/\s+/g,' ').split(' '),lines=[];let line='';for(const word of words){if(font.widthOfTextAtSize(line+' '+word,10)>width&&line){lines.push(line);line=word;}else line+=(line?' ':'')+word;}if(line)lines.push(line);if(lines.length>maxLines){lines.length=maxLines;lines[maxLines-1]=lines[maxLines-1].slice(0,-3)+'...';}return lines.join('\n');};
 let y=698;for(const[label,value]of [['Customer',repair.ownerName],['Vehicle',[repair.year,repair.make,repair.model].filter(Boolean).join(' ')],['VIN / mileage',[repair.vin,repair.mileage??''].filter(v=>v!=='').join(' / ')],['Phone / email',[repair.phone,repair.email].filter(Boolean).join(' / ')],['Appointment',repair.diagnostic?repair.diagnostic.date+' at '+repair.diagnostic.time+' (Indiana time)':'Not scheduled']]){text(label,40,y,9,bold);text(wrap(value,422,2),140,y,10);y-=30;}
 text('Repair requested',40,537,10,bold);text(wrap(repair.neededRepairs,528,4),40,520,10);
 const field=(name,label,top,height,max,value='',multiline=false,x=40,width=532)=>{text(label,x,top+height+8,10,bold);const f=form.createTextField(name);f.setMaxLength(max);if(multiline)f.enableMultiline();f.setText(safe(value));f.addToPage(page,{x,y:top,width,height,font,borderWidth:.8,borderColor:rgb(.65,.72,.77),backgroundColor:rgb(.96,.98,1)});f.setFontSize(10);return f;};
 field('diagnostic_name','Person completing diagnostics *',426,26,150,values.name,false,40,340);
 field('diagnostic_hours','Diagnostic hours (optional)',426,26,5,values.diagnosticHours??'',false,400,172);
 field('diagnostic_notes','Diagnostic findings *',257,139,6000,values.notes,true);
 const noParts=form.createCheckBox('no_parts');noParts.addToPage(page,{x:40,y:227,width:13,height:13,borderWidth:1});if(values.noParts)noParts.check();text('No parts are needed (otherwise list parts below)',60,230,10);
 field('diagnostic_parts','Parts ordered / needed',87,110,6000,values.partsOrdered,true);
 // Hidden read-only fields bind uploads to one issued request and appointment.
 for(const[name,value]of Object.entries({dtm_request:repair.id,dtm_grant:key})){const f=form.createTextField(name);f.setText(String(value));f.enableReadOnly();}
 text('Diagnostic hours: blank uses Setup default; enter 0 for no diagnostic time.',40,76,9);
 text('Fill this form, save the PDF, then upload it through your diagnostic link.',40,62,9);
 if(url){text('Open diagnostic link to upload and submit this saved PDF',40,44,10,bold);const annotation=doc.context.obj({Type:'Annot',Subtype:'Link',Rect:[40,38,570,58],Border:[0,0,0],A:{Type:'Action',S:'URI',URI:PDFString.of(url)}});page.node.addAnnot(doc.context.register(annotation));}
 else text('Staff copy: submit results in DriveWise or use your assigned diagnostic link.',40,44,9);
 form.updateFieldAppearances(font);doc.setTitle('DriveWise diagnostic results');doc.setAuthor('Downtown Ministries');
 return Buffer.from(await doc.save());
}
function pdfBytes(data){if(typeof data!=='string'||data.length>6000000||!/^[A-Za-z0-9+/]+={0,2}$/.test(data))fail('Choose the saved fillable PDF, up to 4.5 MB.');const bytes=Buffer.from(data,'base64');if(bytes.length>4500000||bytes.subarray(0,5).toString()!=='%PDF-')fail('Choose a valid saved fillable PDF, up to 4.5 MB.');return bytes;}
function parseDiagnosticPdf(bytes){return new Promise((resolve,reject)=>{const worker=new Worker(path.join(__dirname,'diagnostic-pdf-worker.js'),{workerData:bytes,resourceLimits:{maxOldGenerationSizeMb:64}});const timer=setTimeout(()=>{worker.terminate();reject(Object.assign(Error('This PDF could not be read safely. Use the original fillable form or enter results online.'),{statusCode:400}));},8000);const end=()=>clearTimeout(timer);worker.once('message',result=>{end();worker.terminate();if(result.ok)resolve(result.values);else reject(Object.assign(Error('Could not read this saved form. Use the original fillable PDF with its form fields, or enter results online.'),{statusCode:400}));});worker.once('error',()=>{end();reject(Object.assign(Error('This PDF could not be read. Enter the diagnostic results online instead.'),{statusCode:400}));});worker.once('exit',code=>{if(code!==0){end();reject(Object.assign(Error('This PDF could not be read. Enter the diagnostic results online instead.'),{statusCode:400}));}});});}
module.exports={diagnosticForm,parseDiagnosticPdf,pdfBytes};
