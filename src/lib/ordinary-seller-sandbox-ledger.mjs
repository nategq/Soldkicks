// Short immutable operations; use only a locally validated, otherwise explicitly scoped Sandbox adapter.
// Keep the private table entirely outside public schema/PostgREST. Never use the legacy or auction ledger.
export function ordinarySandboxLedger(db){
 const q=(sql,args)=>db.query(sql,args);
 const table='soldkicks_private.ordinary_marketplace_sandbox_enrollment';
 const changed=async(sql,args)=>(await q(sql,args)).rows.length===1;
 return {
  reserve:async(actor,at)=>(await q(`INSERT INTO ${table}(actor_id,created_at) VALUES($1,$2)
    ON CONFLICT(actor_id) DO UPDATE SET actor_id=excluded.actor_id
    RETURNING actor_id AS actor,request_id AS "requestId",created_at AS "createdAt",account_id AS "accountId"`,[actor,at])).rows
    .map(row=>({...row,createdAt:Number(row.createdAt)}))[0],
  bind:(actor,request,id)=>changed(`UPDATE ${table} SET account_id=$3
    WHERE actor_id=$1 AND request_id=$2 AND (account_id IS NULL OR account_id=$3)
    RETURNING actor_id`,[actor,request,id]),
  issue:(actor,id,nonce,exp,at)=>changed(`UPDATE ${table} SET state_nonce=$3,state_expires_at=$4,state_consumed_at=NULL
    WHERE actor_id=$1 AND account_id=$2 AND $4::bigint>$5::bigint
    RETURNING actor_id`,[actor,id,nonce,exp,at]),
  consume:(actor,id,nonce,exp,at)=>changed(`UPDATE ${table} SET state_consumed_at=$5
    WHERE actor_id=$1 AND account_id=$2 AND state_nonce=$3 AND state_expires_at=$4 AND state_expires_at>$5
      AND state_consumed_at IS NULL
    RETURNING actor_id`,[actor,id,nonce,exp,at]),
  complete:(actor,id,nonce,at)=>changed(`UPDATE ${table} SET readiness_checked_at=$4
    WHERE actor_id=$1 AND account_id=$2 AND state_nonce=$3 AND state_consumed_at IS NOT NULL
      AND state_consumed_at<=$4 AND state_expires_at>$4
    RETURNING actor_id`,[actor,id,nonce,at]),
 };
}
