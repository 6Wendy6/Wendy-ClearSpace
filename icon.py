import math,struct,zlib,sys
def chunk(k,v):return struct.pack('>I',len(v))+k+v+struct.pack('>I',zlib.crc32(k+v))
def pixel(x,y):
    if math.hypot(max(abs(x)-.575,0),max(abs(y)-.575,0))>.275:return (0,0,0,0)
    col=(12,round(73+26*x-18*y),round(79+16*x-12*y),255)
    r=math.hypot(x,y)
    if .42<r<.585:
        col=(58,139,137,255)
        if math.atan2(x,-y)>-2.1:col=(143,249,199,255)
    if math.hypot(x+.435,y-.252)<.083 or math.hypot(x,y-.503)<.083:col=(143,249,199,255)
    if abs(x)**.63+abs(y)**.63<.461:col=(240,255,249,255)
    return col
def png(n):
    rows=bytearray()
    for i in range(n):
        rows.append(0)
        for j in range(n):
            rows.extend(pixel((j+.5)*2/n-1,(i+.5)*2/n-1))
    return b'\211PNG\r\n\032\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',n,n,8,6,0,0,0))+chunk(b'IDAT',zlib.compress(rows,9))+chunk(b'IEND',b'')
def item(t,b):return t+struct.pack('>I',len(b)+8)+b
open(sys.argv[1],'wb').write(item(b'icns',b''.join(item(k,png(n)) for n,k in [(32,b'icp5'),(64,b'icp6'),(128,b'ic07'),(256,b'ic08'),(512,b'ic09')])))
