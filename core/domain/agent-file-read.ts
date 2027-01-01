// The Python that reads an agent's file on the machine that holds it, for each look that shows one from there.

/**
 * What each script here starts with. `full` gives the path a row names as an absolute one. `opened` opens a folder, which
 * must still be the one `known` names when it is given, and `below` opens a file at or under it, following no link on the
 * way. `fields` tells one state of a file from another.
 */
export const OPEN_AGENT_FILE = `import os,sys,stat,json,errno
def refuse(why): print(json.dumps({'refused':why}));sys.exit()
def full(path,project):
 if path.startswith('~/'): path=os.path.expanduser(path)
 if os.path.isabs(path): return path
 if not project or not os.path.isabs(project): refuse('no-folder')
 return os.path.join(project,path)
def number_of(at):
 found=os.fstat(at)
 return '%d:%d'%(found.st_dev,found.st_ino)
def opened(folder,known):
 at=os.open(folder,os.O_RDONLY|os.O_DIRECTORY)
 number=number_of(at)
 if known and number!=known: raise ValueError('The folder changed since the file was opened.')
 return at,number
def below(at,path):
 parts=path.split('/')
 if any(part in ('','.','..') for part in parts): raise ValueError('The path leaves the folder.')
 at=os.dup(at)
 try:
  for part in parts[:-1]:
   inner=os.open(part,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=at)
   os.close(at);at=inner
  return os.open(parts[-1],os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=at)
 finally: os.close(at)
fields=lambda s:(s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
`

/**
 * Says what the path $1 leads to, a relative one from the folder $2: a file, a folder or a program, its real path, and for
 * a file its folder's number on disk, its name, its size and its state. A link counts as the file it leads to, when that
 * is in the link's folder or below. The link's folder is opened before the path is followed, so a folder put in its place
 * meanwhile gives no file. It prints a `refused` for a file it cannot give for a reason it knows.
 */
export const FIND_AGENT_FILE = `${OPEN_AGENT_FILE}
path=full(sys.argv[1],sys.argv[2])
if not os.path.exists(path): refuse('gone')
at,_=opened(os.path.dirname(path),'')
named=os.path.realpath(os.path.dirname(path))
real=os.path.realpath(path)
if os.path.isdir(real): print(json.dumps({'kind':'folder','path':real}));sys.exit()
folder,name=os.path.split(real)
if os.path.commonpath([named,folder])!=named: refuse('linked-out')
for step in os.path.relpath(folder,named).split('/'): at=os.open(step,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=at)
found=os.fstat(below(at,name))
if not stat.S_ISREG(found.st_mode): refuse('not-a-file')
kind='program' if found.st_mode&0o111 else 'file'
state=':'.join(map(str,fields(found)))
print(json.dumps({'kind':kind,'path':real,'folder':folder,'number':number_of(at),'name':name,'size':found.st_size,'state':state}))`

/** Lists the size and state of each file named in the JSON list $3 that is at or under the folder $1, still numbered $2. */
export const FIND_BESIDE = `${OPEN_AGENT_FILE}
at,_=opened(sys.argv[1],sys.argv[2])
found=[]
for name in json.loads(sys.argv[3]):
 try: fd=below(at,name)
 except (OSError,ValueError): continue
 s=os.fstat(fd);os.close(fd)
 if stat.S_ISREG(s.st_mode): found.append({'name':name,'size':s.st_size,'state':':'.join(map(str,fields(s)))})
print(json.dumps(found))`

/** The exit code of `READ_PARTS` when a file is no longer in the state it was found in. */
export const CHANGED_CODE = 9

/**
 * Prints the bytes of parts of files at or under the folder $1, still numbered $2, one after another. The JSON list $3
 * gives each part's file, the state it was found in, where the part starts and its length.
 */
export const READ_PARTS = `${OPEN_AGENT_FILE}
at,_=opened(sys.argv[1],sys.argv[2])
for name,state,start,length in json.loads(sys.argv[3]):
 try: fd=below(at,name)
 except FileNotFoundError: sys.exit(${CHANGED_CODE})
 isSame=lambda:':'.join(map(str,fields(os.fstat(fd))))==state
 if not isSame(): sys.exit(${CHANGED_CODE})
 os.lseek(fd,start,os.SEEK_SET)
 while length>0:
  part=os.read(fd,min(1048576,length))
  if not part: sys.exit(${CHANGED_CODE})
  sys.stdout.buffer.write(part)
  length-=len(part)
 if not isSame(): sys.exit(${CHANGED_CODE})
 os.close(fd)
sys.stdout.buffer.flush()`
