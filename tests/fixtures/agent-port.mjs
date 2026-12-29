// Only the test process remaps the fixed origin to an ephemeral loopback port.
// Never contact a developer's running proxy during the suite.
const request = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input);
  if (url.origin !== "http://127.0.0.1:3001" || !/^\d+$/.test(process.env.TEST_PORT)) throw Error();
  url.port = process.env.TEST_PORT;
  return request(url, init);
};
