import { S3Disk } from '@nestjs/storage';

const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET } =
  process.env;
const missing = Object.entries({
  R2_ACCOUNT_ID,
  R2_ACCESS_KEY_ID,
  R2_SECRET_ACCESS_KEY,
  R2_BUCKET,
})
  .filter(([, v]) => !v)
  .map(([k]) => k);
if (missing.length) {
  console.error(`Missing in .env: ${missing.join(', ')}`);
  process.exit(1);
}

const disk = new S3Disk({
  bucket: R2_BUCKET!,
  region: 'auto',
  endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: R2_ACCESS_KEY_ID!,
    secretAccessKey: R2_SECRET_ACCESS_KEY!,
  },
  timeout: '20s',
});
const key = `healthchecks/${Date.now()}.txt`;
try {
  await disk.put(key, Buffer.from('ok'), { contentType: 'text/plain' });
  console.log('1/3 upload: ok');
  const res = await fetch(await disk.signedUrl(key, { expiresIn: '1m' }));
  if (!res.ok || (await res.text()) !== 'ok')
    throw new Error(`signed link returned ${res.status}`);
  console.log('2/3 signed link: ok');
  await disk.delete(key);
  console.log(
    '3/3 delete: ok\nR2 is ready. Set STORAGE_DRIVER=r2 in .env and restart the API.',
  );
} catch (error) {
  console.error(
    `R2 check failed: ${error instanceof Error ? error.message : error}`,
  );
  console.error(
    'Check the account ID, that the token has Object Read & Write on this bucket, and the bucket name.',
  );
  process.exit(1);
}
