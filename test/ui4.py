import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        pg = await b.new_page(viewport={'width':400,'height':900})
        pg.on('console', lambda m: print('console', m.text))
        pg.on('pageerror', lambda e: print('pageerror', e))
        pg.on('request', lambda r: print('req', r.method, r.url) if '/api' in r.url else None)
        await pg.goto('http://localhost:10055/#account'); await pg.wait_for_timeout(400)
        await pg.fill('#l-user','Test.User'); await pg.fill('#l-pass','good'); await pg.click('#l-go')
        await pg.wait_for_timeout(1500)
        print(await pg.evaluate("document.querySelector('#lmsg').textContent"))
        await b.close()
asyncio.run(main())
