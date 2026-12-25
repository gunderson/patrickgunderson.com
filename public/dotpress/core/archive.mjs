export function zipFiles(jobs,content,archiveName) {
  const encode=s=>new TextEncoder().encode(s);
  const u16=n=>[n&255,n>>>8&255], u32=n=>[...u16(n),...u16(n>>>16)];
  const table=Uint32Array.from({length:256},(_,n)=>{
    for (let i=0;i<8;i++) n=n&1 ? (n>>>1)^0xedb88320 : n>>>1;
    return n;
  });
  const entries=[],directory=[];
  let offset=0,size=0;
  for (const job of jobs) {
    const name=encode(archiveName(job.file)), bytes=encode(content(job));
    let crc=-1;
    for (const b of bytes) crc=(crc>>>8)^table[(crc^b)&255];
    const info=[...u16(20),...u16(0),...u16(0),...u16(0),...u16(33),...u32(~crc),
      ...u32(bytes.length),...u32(bytes.length),...u16(name.length),...u16(0)];
    const local=new Uint8Array([...u32(0x04034b50),...info,...name]);
    const central=new Uint8Array([...u32(0x02014b50),...u16(20),...info,...new Array(10).fill(0),...u32(offset),...name]);
    entries.push(local,bytes);
    directory.push(central);
    offset+=local.length+bytes.length;
    size+=central.length;
  }
  const end=new Uint8Array([...u32(0x06054b50),0,0,0,0,...u16(jobs.length),...u16(jobs.length),...u32(size),...u32(offset),0,0]);
  return new Blob([...entries,...directory,end],{type:'application/zip'});
}
