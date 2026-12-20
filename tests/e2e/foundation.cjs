const assert=require('node:assert/strict')
module.exports=async function checkFoundation(p,navigate){
 await p.getByText('API, database and worker online').waitFor({timeout:9000});
 await p.locator('.healthGrid button').filter({hasText:'Local model'}).click()
 await p.getByRole('dialog',{name:'Local model'}).getByText('Last recorded issue').waitFor()
 await p.keyboard.press('Escape')
 assert.equal(await p.locator('.resourceMeters progress').count(),3)
 await p.screenshot({path:'test-results/service-health.png'})
 const response = p.waitForResponse(r=>r.url().endsWith('/checks') && r.request().method()==='POST');
 await p.getByText('Run check').click();
 const submitted = await response;
 assert.equal(submitted.status(),202);
 const id = submitted.request().postDataJSON().id;
 await p.locator('.log summary').first().getByText(id.slice(0,8)).waitFor({timeout:10000});
 await p.locator('.log summary').first().getByText('completed').waitFor({timeout:11000})
 await p.locator('.log summary').first().click();
 await p.getByText(/Worker result: 6 × 7 = 42/).first().waitFor();
 assert.equal(await p.locator('.detail code').first().textContent(),id);
 console.log('PASS desktop',await p.locator('.detail code').first().textContent());
 await p.screenshot({path:'test-results/task001.png'});
 await p.getByLabel('Switch theme').click();
 await p.locator('.page.light').waitFor();
 await p.setViewportSize({width:375,height:760});
 await p.reload({waitUntil:'networkidle'});
 await p.locator('.page.light').waitFor();
 await navigate('Service health');
 await p.getByText('API, database and worker online').waitFor()
 await p.screenshot({path:'test-results/service-mobile.png'})
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 // Simulate a gateway serving a non-API response without generating network errors.
 await p.route('**/api/v1/health',r=>r.fulfill({status:200,contentType:'text/html',body:'offline'}));
 await p.getByLabel('Refresh status').click();
 await p.getByText('API unreachable').waitFor({timeout:4000});
 assert(await p.getByText('Run check').isDisabled());
 await p.getByText(/Stale · Last successful reading/).waitFor()
 assert.equal(await p.locator('.resourceMeters progress').count(),3)
 console.log('PASS component details and stale readings with actions disabled')
 await p.unroute('**/api/v1/health');
 await p.getByLabel('Refresh status').click();
 await p.getByText('API, database and worker online').waitFor({timeout:4000});
}
