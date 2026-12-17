import test from 'node:test';
import assert from 'node:assert/strict';
import { readVisits, visitDetails, withVisitDetails } from '../src/utils/visits.js';

test('orders sharing an MR retain their own flags and notes, including blank values', () => {
  const patients = Object.freeze({
    id: 8, mr_number: 1001, film: true, image: true, report: true,
    reporting: 'Previous report', history: 'Previous history', referred_by: 'Doctor A',
  });
  const old = { id: 1, patients, visit_details: null };
  const current = withVisitDetails({
    id: 2, patients,
    visit_details: {
      film: false, image: false, report: false, reporting: '', history: null, referred_by: 'Doctor B',
    },
  });
  assert.deepEqual(visitDetails(current.patients), {
    film: false, image: false, report: false, reporting: '', history: null, referred_by: 'Doctor B',
  });
  assert.equal(current.patients.mr_number, 1001);
  assert.equal(withVisitDetails(old).patients, patients);
});

test('editing a legacy visit keeps MR and patient identity outside visit details', () => {
  const patients = { id: 8, mr_number: 1001, reporting: 'Original' };
  const details = visitDetails(patients);
  details.reporting = 'Edited';
  assert.deepEqual(details, { reporting: 'Edited' });
  assert.equal(patients.reporting, 'Original');
});

test('legacy reads retry only for the missing column', async () => {
  const calls = [];
  const result = await readVisits(fields => {
    calls.push(fields);
    return fields ? { error: { message: 'column orders.visit_details does not exist' } } : { data: [] };
  });
  assert.deepEqual(calls, ['visit_details,', '']);
  assert.deepEqual(result.data, []);
  const failure = { error: { message: 'Connection failed' } };
  assert.equal(await readVisits(() => failure), failure);
});
