import re,sys,glob
def block(s,name):
    i=s.find('(symbol "%s"'%name)
    if i<0: return None
    d=0;j=i
    while True:
        if s[j]=='(':d+=1
        elif s[j]==')':
            d-=1
            if d==0:break
        j+=1
    return s[i:j+1]
def pins(lib,name):
    s=open('/usr/share/kicad/symbols/%s.kicad_sym'%lib).read()
    b=block(s,name)
    if b is None: return None,None
    ext=re.search(r'\(extends "([^"]+)"\)',b)
    fp=re.search(r'\(property "Footprint" "([^"]*)"',b)
    if ext:
        b2=block(s,ext.group(1)); p=list(re.findall(r'\(pin (\w+) \w+.*?\(name "([^"]*)".*?\(number "([^"]*)"',b2,re.S))
    else: p=list(re.findall(r'\(pin (\w+) \w+.*?\(name "([^"]*)".*?\(number "([^"]*)"',b,re.S))
    return (fp.group(1) if fp else ''),sorted(set((n,nm,t) for t,nm,n in p),key=lambda x:(len(x[0]),x[0]))
if __name__=='__main__':
    for arg in sys.argv[1:]:
        lib,name=arg.split(':')
        fp,p=pins(lib,name)
        print('==',arg,'fp=',fp)
        if p: print('  '+'; '.join(f'{n}={nm}' for n,nm,t in p))
        else: print('  NOT FOUND')
