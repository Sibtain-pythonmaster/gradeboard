import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        pg = await b.new_page(viewport={'width':400,'height':900})
        await pg.goto('http://localhost:10055/#account'); await pg.wait_for_timeout(400)
        await pg.fill('#l-user','Test.User'); await pg.fill('#l-pass','good'); await pg.click('#l-go')
        for t in range(10):
            await pg.wait_for_timeout(600)
            st = await pg.evaluate("[document.querySelector('#sync').hidden, document.querySelector('#sync-t').textContent, document.querySelector('#sync-p').textContent, document.querySelector('#prog').className]")
            print(t, st)
            if t == 3:
                await pg.evaluate("scrollTo(0,0)"); await pg.screenshot(path='/home/claude/gb-server/p1.png')
                await pg.evaluate("document.querySelector('#prog').scrollIntoView()"); await pg.screenshot(path='/home/claude/gb-server/p2.png')
        await b.close()
asyncio.run(main())
