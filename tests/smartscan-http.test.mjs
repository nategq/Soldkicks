import test from 'node:test';
import assert from 'node:assert/strict';
import {readScanJson,scanHttpError} from '../src/app/scan/scan-http.ts';

test('scan errors retain the actual HTTP status and actionable server message',async()=>{
  for(const [status,message] of [[401,'Log in to continue'],[403,'Invalid request origin'],[500,'Service error'],[503,'Optional AI temporarily unavailable']]){
    await assert.rejects(readScanJson(Response.json({error:message},{status}),'SmartScan'),
      {message:`SmartScan (HTTP ${status}): ${message}`});
  }
  await assert.rejects(readScanJson(new Response('<html>raw error</html>',{status:500}),'Matching catalog'),
    {message:'Matching catalog (HTTP 500): The scan service encountered an error. Try again shortly.'});
  assert.equal(scanHttpError('SmartScan',429,null).message,'SmartScan (HTTP 429): Too many lookups. Wait a minute and try again.');
  assert.deepEqual(await readScanJson(Response.json({matches:[]}),'SmartScan'),{matches:[]});
});
