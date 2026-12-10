const {pool}=require('./db');

// Serialize clinical writes with completion, cancellation, and attendance changes.
async function withEditableConsultation(id,doctorId,write){
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const result=await client.query('SELECT id,status FROM appointments WHERE id=$1 AND doctor_id=$2 AND attended_by=$2 FOR UPDATE',[id,doctorId]);
    if(!result.rowCount)throw Object.assign(new Error('Only the attending doctor can edit this consultation.'),{status:404});
    if(['COMPLETED','CANCELLED'].includes(result.rows[0].status))throw Object.assign(new Error('Completed or cancelled consultations are read only. Book a new appointment for follow-up.'),{status:409});
    const value=await write(client);
    await client.query('COMMIT');return value;
  }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
module.exports={withEditableConsultation};
