const https = require('https');

const options = {
  hostname: 'api.github.com',
  path: '/search/code?q=filename:PlayfairDisplay-Bold.ttf',
  method: 'GET',
  headers: {
    'User-Agent': 'Mozilla/5.0',
    'Accept': 'application/vnd.github.v3+json'
  }
};

https.get(options, (res) => {
  let body = '';
  res.on('data', (chunk) => { body += chunk; });
  res.on('end', () => {
    try {
      if (res.statusCode !== 200) {
        throw new Error(`HTTP Status ${res.statusCode}: ${body}`);
      }
      const data = JSON.parse(body);
      console.log(`Found ${data.total_count} matches.`);
      
      const topMatches = data.items.slice(0, 5);
      topMatches.forEach((item, index) => {
        const rawUrl = `https://raw.githubusercontent.com/${item.repository.full_name}/${item.repository.default_branch}/${item.path}`;
        console.log(`\nMatch ${index + 1}:`);
        console.log(`- Repo: ${item.repository.full_name}`);
        console.log(`- Path: ${item.path}`);
        console.log(`- Raw URL: ${rawUrl}`);
      });
    } catch (e) {
      console.error('Failed:', e.message);
    }
  });
}).on('error', (err) => {
  console.error('Request failed:', err.message);
});
