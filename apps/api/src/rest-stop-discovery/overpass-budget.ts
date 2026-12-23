/** Process-wide admission for both discovery endpoints: one logical upstream
 * search at a time, bounded waiting queue, and six attempts per rolling minute.
 * The caller's deadline includes queue time; cancellation removes queued work.
 */
export class OverpassBudget {
  private pending=0
  private tail:Promise<void>=Promise.resolve()
  private attempts:number[]=[]
  private cooldownUntil=0
  constructor(private readonly now:()=>number=Date.now){}
  async run<T>(signal:AbortSignal,task:()=>Promise<T>):Promise<T>{
    if(signal.aborted)throw Error('cancelled-or-deadline')
    if(this.pending>=16)throw Error('queue-capacity')
    this.pending++
    const previous=this.tail
    let release!:()=>void
    const slot=new Promise<void>(resolve=>{release=resolve})
    this.tail=previous.then(()=>slot)
    let abort!:()=>void
    try{
      await Promise.race([previous,new Promise<never>((_,reject)=>{
        abort=()=>reject(Error('cancelled-or-deadline'))
        signal.addEventListener('abort',abort,{once:true})
        if(signal.aborted)abort()
      })])
      if(signal.aborted)throw Error('cancelled-or-deadline')
      return await task()
    }finally{
      if(abort)signal.removeEventListener('abort',abort)
      this.pending--;release()
    }
  }
  take():boolean{
    const now=this.now()
    this.attempts=this.attempts.filter(t=>t>now-60000)
    if(now<this.cooldownUntil||this.attempts.length>=6)return false
    this.attempts.push(now);return true
  }
  coolDown(retryAfter:string|null){
    const now=this.now(),seconds=retryAfter!==null&&/^\d+$/.test(retryAfter)?Number(retryAfter):NaN
    const date=retryAfter===null?NaN:Date.parse(retryAfter)
    const until=Number.isFinite(seconds)?now+seconds*1000:Number.isFinite(date)?date:now+60000
    this.cooldownUntil=Math.max(this.cooldownUntil,now+60000,until)
  }
}
export const sharedOverpassBudget=new OverpassBudget()
