const test=require('node:test');
const assert=require('node:assert/strict');
const { bookingDeclaration }=require('../server/patient');
const categories=require('../assets/consultation-categories.json');

const booking={service:categories[0],consultationType:'NEW'};
const patient={display_name:'Terms Test Patient'};
const declaration={medicalConsent:true,accuracyConsent:true,declarationName:patient.display_name};

test('booking requires explicit acceptance of the cancellation and rescheduling terms',async()=>{
  await assert.rejects(bookingDeclaration(booking,patient,declaration),/accept the booking terms/);
  await assert.rejects(bookingDeclaration(booking,patient,{...declaration,termsAccepted:'true'}),/accept the booking terms/);
  const consent=await bookingDeclaration(booking,patient,{...declaration,termsAccepted:true});
  assert.equal(consent.bookingTerms.accepted,true);
  assert.equal(consent.bookingTerms.patientRescheduleLimit,1);
  assert.match(consent.bookingTerms.cancellation,/no refund/);
  assert.ok(Number.isFinite(Date.parse(consent.bookingTerms.acceptedAt)));
});
