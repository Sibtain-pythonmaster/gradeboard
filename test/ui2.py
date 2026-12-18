import asyncio
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        pg = await b.new_page(viewport={'width':400,'height':900})
        errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.goto('http://localhost:10055/#account'); await pg.wait_for_timeout(400)
        await pg.fill('#l-user','Test.User'); await pg.fill('#l-pass','good'); await pg.click('#l-go')
        await pg.wait_for_timeout(2600); await pg.screenshot(path='/home/claude/gb-server/p1.png')
        await pg.wait_for_selector('text=Grades updated', timeout=90000)
        print('errs', errs)
        await b.close()
asyncio.run(main())
