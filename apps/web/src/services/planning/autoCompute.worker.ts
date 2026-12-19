/**
 * Dedicated module-worker entry. Geographic assets are same-origin, versioned
 * application files. One request per worker; main-thread termination interrupts
 * synchronous optimization, including cases where a cancel message cannot run.
 */
import { runComputationRequest } from './autoComputeRunner.ts'
import { createGeographicAssetReader } from './geographicProvider.ts'
import type { ComputeResponse } from './computationProtocol.ts'

const scope=self as unknown as {
  location:Location;onmessage:((event:MessageEvent<unknown>)=>void)|null;postMessage:(value:ComputeResponse)=>void
}
let started=false
scope.onmessage=event=>{
  if(started)throw Error('Auto Compute worker accepts one request')
  started=true
  const reader=createGeographicAssetReader(new URL(import.meta.env.BASE_URL+'planning-geography/',scope.location.origin))
  void runComputationRequest(event.data,response=>scope.postMessage(response),{reader}).catch(error=>{
    // A malformed envelope has no trusted identity. Raise a worker-channel error.
    setTimeout(()=>{throw error},0)
  })
}
