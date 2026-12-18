const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
 const p=await browser.newPage({viewport:{width:1280,height:880}});
 const errors=[];
 p.on('pageerror',e=>{console.log(e.message);errors.push(e.message)});
 await p.goto('http://127.0.0.1:5173/',{waitUntil:'networkidle'});
 await p.getByText('All services online').waitFor({timeout:9000});
 const response = p.waitForResponse(r=>r.url().endsWith('/checks') && r.request().method()==='POST');
 await p.getByText('Run check').click();
 const submitted = await response;
 assert.equal(submitted.status(),202);
 const id = submitted.request().postDataJSON().id;
 await p.locator('summary').first().getByText(id.slice(0,8)).waitFor({timeout:10000});
 await p.locator('summary').first().getByText('completed').waitFor({timeout:11000})
 await p.locator('summary').first().click();
 await p.getByText(/Worker result: 6 × 7 = 42/).first().waitFor();
 assert.equal(await p.locator('.detail code').first().textContent(),id);
 console.log('PASS desktop',await p.locator('.detail code').first().textContent());
 await p.screenshot({path:'test-results/task001.png'});
 await p.getByLabel('Switch theme').click();
 await p.setViewportSize({width:375,height:760});
 await p.reload({waitUntil:'networkidle'});
 assert.equal(await p.locator('.page.light').count(),1);
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await p.route('**/api/v1/health',r=>r.abort());
 await p.getByLabel('Refresh status').click();
 await p.getByText('API unreachable').waitFor({timeout:4000});
 assert(await p.getByText('Run check').isDisabled());
 await p.unroute('**/api/v1/health');
 await p.getByLabel('Refresh status').click();
 await p.getByText('All services online').waitFor({timeout:4000});
 assert.deepEqual(errors,[]);
 console.log('PASS mobile, theme, simulated disconnect and recovery')
 } finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
