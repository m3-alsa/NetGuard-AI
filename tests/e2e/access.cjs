const { chromium } = require('playwright-core')
const { randomUUID } = require('node:crypto')
const assert = require('node:assert/strict')
const checkFoundation = require('./foundation.cjs')

async function test() {
  // The isolated test runner passes temporary credentials over stdin.
  const {temporary} = JSON.parse(require('node:fs').readFileSync(0,'utf8'))
  const browser = await chromium.launch({channel:'msedge',headless:true})
  const p = await browser.newPage({viewport:{width:1440,height:900}})
  const errors=[]
  p.setDefaultTimeout(25000)
  p.on('pageerror',e=>errors.push(e.message))
  p.on('console',e=>{
    if(e.type()==='error' && !/status of (401|403)/.test(e.text()))errors.push(e.text())
  })
  const button = name=>p.getByRole('button',{name,exact:true})
  const fill = (name,value)=>p.locator('input[name="'+name+'"]').fill(value)
  const heading = name=>p.getByRole('heading',{name,exact:true}).waitFor()
  const screen = async name=>{
    assert.equal(await p.locator('vite-error-overlay').count(),0)
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await p.screenshot({path:'test-results/'+name+'.png',fullPage:true})
  }
  async function signIn(username,password) {
    await fill('username',username)
    await fill('password',password)
    await button('Sign in').click()
  }
  async function change(password) {
    await heading('Change password')
    const next=randomUUID()
    await fill('current',password)
    await fill('password',next)
    await fill('confirm',next)
    await button('Save password').click()
  }
  try {
    await p.goto('http://127.0.0.1:5183/',{waitUntil:'load',timeout:45000})
    assert.equal(await p.title(),'NetGuard AI')
    await heading('Sign in')
    await screen('login')
    await signIn('manager',temporary)
    await change(temporary)
    await heading('Operations overview')
    await button('Employees').click()
    const credentials={}
    for(const role of ['analyst','reviewer']){
      await button('New account').click()
      await fill('name','Sample '+role)
      await fill('username',role)
      await fill('employee',role+'-01')
      await p.locator('dialog select').selectOption(role)
      await button('Create account').click()
      credentials[role]=await p.locator('output').textContent()
      await button('Done').click()
      await button('Sample '+role).waitFor()
    }
    await screen('employees')
    await button('Sample analyst').click()
    await button('Disable account').click()
    await button('Disable account').click()
    await p.getByRole('row').filter({hasText:'Sample analyst'}).getByText('Disabled').waitFor()
    await button('Sample analyst').click()
    await button('Enable account').click()
    await button('Enable account').click()
    await p.getByRole('row').filter({hasText:'Sample analyst'}).getByText('Active').waitFor()
    await button('Sample analyst').click()
    await button('Reset password').click()
    await button('Reset password').click()
    credentials.analyst=await p.locator('output').textContent()
    await button('Done').click()
    await button('Overview').click()
    await heading('Operations overview')
    await screen('manager')
    await button('Service health').click()
    await checkFoundation(p)
    await button('Sign out').click()
    for(const role of ['analyst','reviewer']){
      await signIn(role,credentials[role])
      await change(credentials[role])
      await heading(role==='analyst'?'My workspace':'Review queue')
      assert.equal(await button('Employees').count(),0)
      assert.equal(await p.evaluate(async()=> (await fetch('/api/v1/accounts')).status),403)
      assert.equal(await p.locator('.page.light').count(),0)
      await p.setViewportSize({width:1440,height:900})
      await screen(role)
      if(role==='analyst'){
        await button('Customize').click()
        await button('Hide').first().click()
        await button('Show').waitFor()
        await button('Close').click()
        await p.reload()
        await heading('My workspace')
        assert.equal(await p.locator('.cards button').count(),5)
      }
      await p.setViewportSize({width:375,height:760})
      await button('Sign out').click()
      await heading('Sign in')
    }
    await screen('login-mobile')
    await signIn('invaliddemo','intentionally-wrong')
    await p.getByText('Invalid username or password.').waitFor()
    await screen('signin-error')
    assert.deepEqual(errors,[])
    console.log('PASS login, employee creation, password rotation, three roles, denial, logout, mobile and health')
  } catch(e) {
    console.error('QA failure:',e.name, e.message.split('\n')[0],errors,
      await p.locator('h1,[role=alert]').allTextContents())
    process.exitCode=1
  } finally { await browser.close() }
}
test().catch(e=>{console.error(e.name);process.exitCode=1})
