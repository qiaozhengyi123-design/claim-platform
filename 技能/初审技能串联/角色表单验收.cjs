'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('../../程序/python/Lib/site-packages/playwright/driver/package');
const read=fs.readFileSync(path.join(__dirname,'../../../总助手/规则/读取页面.js'),'utf8');
const bridge=fs.readFileSync(path.join(__dirname,'../../../分项办事员/网页办事员/内容.js'),'utf8');
const item=(name,value)=>'<div class="el-form-item"><label class="el-form-item__label">'+name+'</label><div class="el-form-item__content"><input value="'+value+'"></div></div>';
const form=(anchor,value,id)=>'<form>'+item(anchor,value)+item('证件号码',id)+item('联系电话',id+'-P')+item('证件类型','111--测试证')+'</form>';
async function run(){
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
   const page=await browser.newPage();
   await page.route('**/*',route=>route.fulfill({contentType:'text/html;charset=utf-8',body:'<body></body>'}));
   await page.goto('https://core.minshenglife.com/offline-test/firstApproveDetail');
   await page.evaluate(()=>{
     window.results=[];
     window.chrome.runtime={sendMessage:(m,cb)=>{
       if(m.type==='AGENT_POLL') cb({ok:true,task:{id:'TEST',action:'read_case'}});
       else {window.results.push(m.result);cb({ok:true});}
     }};
   });
   const customer=form('客户姓名','测试孩子','CHILD');
   const applicant=form('与出险人关系','父母','PARENT').replace('</form>',item('姓名','测试家长')+'</form>');
   const proxy=form('姓名','测试受托人','PROXY');
   await page.addScriptTag({content:bridge});
   async function check(html,expected){
     await page.evaluate(body=>{document.body.innerHTML=body;window.results=[];},html);
     const direct=JSON.parse(await page.evaluate(read));
     await page.waitForFunction(()=>window.results.length>0);
     const plugin=await page.evaluate(()=>window.results.at(-1));
     for(const obj of [direct,plugin]){
       assert.equal(obj.insured,'测试孩子');assert.equal(obj.idNumber,'CHILD');
       assert.equal(obj.phone,'CHILD-P');assert.equal(obj.idType,'111--测试证');
       assert.equal(obj.applicant,expected?'测试家长':'');assert.equal(obj.applicantIdNumber,expected?'PARENT':'');
       assert.equal(obj.applicantPhone,expected?'PARENT-P':'');assert.equal(obj.applicantIdType,expected?'111--测试证':'');
     }
   }
   await check(proxy+applicant+customer+'<div hidden>'+applicant+'</div>',true);
   await check(proxy+customer,false);
   await check(customer+applicant+applicant,false);
 }finally{await browser.close();}
}
run().then(()=>console.log('PASS 双采集入口角色限定、受托人干扰、缺失、隐藏及重复表单')).catch(e=>{console.error(e);process.exitCode=1;});
