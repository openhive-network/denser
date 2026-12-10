const { test } = require('node:test');
const assert = require('node:assert/strict');
const { getLeaves } = require('./translation-validator');
const { compareLocale } = require('./check-smart-signer-translations');

const reference = getLeaves({
  login_form: {
    signin_with_hiveauth: 'HiveAuth',
    use_peakvault: 'Use Peakvault',
    zod_error: { key_without_active_authority: "This key doesn't have active authority. The wallet needs your active key to sign this" }
  }
});

test('a missing key and a label left in English are reported in Polish; a signing service name is not', () => {
  const pl = getLeaves({
    login_form: { signin_with_hiveauth: 'HiveAuth', use_peakvault: 'Use Peakvault' }
  });
  assert.deepEqual(compareLocale(reference, pl, 'pl'), {
    missing: ['login_form.zod_error.key_without_active_authority'],
    extra: [],
    placeholders: [],
    untranslated: ['login_form.use_peakvault']
  });
});

test('elsewhere an English sentence and a short label are both reported', () => {
  const es = getLeaves({
    login_form: {
      signin_with_hiveauth: 'HiveAuth',
      use_peakvault: 'Use Peakvault',
      zod_error: { key_without_active_authority: "This key doesn't have active authority. The wallet needs your active key to sign this" }
    }
  });
  assert.deepEqual(compareLocale(reference, es, 'es').untranslated, [
    'login_form.use_peakvault',
    'login_form.zod_error.key_without_active_authority'
  ]);
});

test("a gender context form of a key is allowed in one locale only, with the key's placeholders", () => {
  const withLabel = getLeaves({
    login_form: {
      signin_with_hiveauth: 'HiveAuth',
      use_peakvault: 'Use Peakvault',
      zod_error: { key_without_active_authority: "This key doesn't have active authority. The wallet needs your active key to sign this" },
      method_info: { label: 'What is {{method}}?' }
    }
  });
  const ar = getLeaves({
    login_form: {
      signin_with_hiveauth: 'HiveAuth',
      use_peakvault: 'استخدام Peakvault',
      zod_error: { key_without_active_authority: 'لا يملك هذا المفتاح صلاحية نشطة.' },
      method_info: { label: 'ما هو {{method}}؟', label_female: 'ما هي {{method}}؟', label_neuter: 'ما {{method}}؟' }
    }
  });
  assert.deepEqual(compareLocale(withLabel, ar, 'ar'), {
    missing: [],
    extra: ['login_form.method_info.label_neuter'],
    placeholders: [],
    untranslated: []
  });

  ar.set('login_form.method_info.label_female', 'ما هي؟');
  assert.deepEqual(compareLocale(withLabel, ar, 'ar').placeholders, [
    'login_form.method_info.label_female: expected [{{method}}], got []'
  ]);
});
