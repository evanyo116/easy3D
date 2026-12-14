import subprocess
subprocess.run('npx esbuild src/app.js --bundle --minify --format=iife --loader:.wasm=binary --platform=browser --external:module --external:node:* --define:import.meta.url=\'"file:///x"\' --legal-comments=eof --outfile=out.js --log-level=warning',shell=True,check=True)
h=open('src/index.html').read(); j=open('out.js').read().replace('</script','<\\/script')
open('index.html','w').write(h.replace('/*APP*/',j))
