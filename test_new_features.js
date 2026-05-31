const http = require('http');

function request(method, url) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, data: JSON.parse(data) }); }
        catch (e) { resolve({ status: res.statusCode, data: data }); }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

async function retryRequest(method, url, retries = 5) {
  for (let i = 0; i < retries; i++) {
    try {
      const result = await request(method, url);
      if (result.status === 200) return result;
      await new Promise(r => setTimeout(r, 500));
    } catch (e) {
      if (i === retries - 1) throw e;
      await new Promise(r => setTimeout(r, 500));
    }
  }
}

async function test() {
  console.log('='.repeat(70));
  console.log('新功能测试 - Docker部署、API增强、可视化功能');
  console.log('='.repeat(70));

  let passed = 0, failed = 0;

  function test(name, fn) {
    try {
      fn();
      console.log(`✓ ${name}`);
      passed++;
    } catch (e) {
      console.log(`✗ ${name}: ${e.message}`);
      failed++;
    }
  }

  function assert(cond, msg) {
    if (!cond) throw new Error(msg || '断言失败');
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('测试组 1: Docker 相关配置文件完整性');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  const fs = require('fs');
  const path = require('path');

  test('Dockerfile 文件存在', () => {
    assert(fs.existsSync(path.join(__dirname, 'Dockerfile')), 'Dockerfile不存在');
    const content = fs.readFileSync(path.join(__dirname, 'Dockerfile'), 'utf8');
    assert(content.includes('FROM node:18-alpine'), '基础镜像不正确');
    assert(content.includes('EXPOSE 3100'), '端口暴露不正确');
    assert(content.includes('npm') && content.includes('start'), '启动命令不正确');
  });

  test('docker-compose.yml 文件存在', () => {
    assert(fs.existsSync(path.join(__dirname, 'docker-compose.yml')), 'docker-compose.yml不存在');
    const content = fs.readFileSync(path.join(__dirname, 'docker-compose.yml'), 'utf8');
    assert(content.includes('3100:3100'), '端口映射不正确');
    assert(content.includes('healthcheck'), '健康检查配置缺失');
    assert(content.includes('transformer.db'), '数据卷配置缺失');
  });

  test('.dockerignore 文件存在', () => {
    assert(fs.existsSync(path.join(__dirname, '.dockerignore')), '.dockerignore不存在');
    const content = fs.readFileSync(path.join(__dirname, '.dockerignore'), 'utf8');
    assert(content.includes('node_modules'), '未忽略node_modules');
    assert(content.includes('*.db'), '未忽略数据库文件');
  });

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('测试组 2: 新API接口测试');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  console.log('  获取最新快照ID...');
  const listRes = await retryRequest('GET', 'http://localhost:3100/api/snapshots');
  assert(listRes.status === 200, '获取快照列表失败');
  const snapshots = listRes.data;
  assert(snapshots.length > 0, '没有可用的快照数据');
  const latestId = snapshots[snapshots.length - 1].id;
  console.log(`  使用快照ID: ${latestId}`);

  console.log('\n  2.1 GET /api/snapshots/:id/profile - 绕组温度剖面');
  const profileRes = await retryRequest('GET', `http://localhost:3100/api/snapshots/${latestId}/profile`);
  test('API返回状态码200', () => assert(profileRes.status === 200, `状态码${profileRes.status}`));
  const p = profileRes.data;
  test('剖面包含winding_temps数组', () => {
    assert(Array.isArray(p.winding_temps), 'winding_temps不是数组');
    assert(p.winding_temps.length === 21, `长度应为21，实际${p.winding_temps.length}`);
  });
  test('剖面包含oil_temps数组', () => {
    assert(Array.isArray(p.oil_temps), 'oil_temps不是数组');
    assert(p.oil_temps.length === 21, `长度应为21，实际${p.oil_temps.length}`);
  });
  test('剖面包含flow_rates数组', () => {
    assert(Array.isArray(p.flow_rates), 'flow_rates不是数组');
    assert(p.flow_rates.length === 21, `长度应为21，实际${p.flow_rates.length}`);
  });
  test('剖面包含热点位置信息', () => {
    assert(typeof p.hot_spot_pos === 'number', 'hot_spot_pos缺失');
    assert(p.hot_spot_pos >= 0 && p.hot_spot_pos <= 1, '热点位置超出范围');
  });
  test('剖面包含温度梯度信息', () => {
    assert(typeof p.temp_gradient === 'number', 'temp_gradient缺失');
  });
  console.log(`    热点位置: ${(p.hot_spot_pos * 100).toFixed(1)}%, 温度梯度: ${p.temp_gradient.toFixed(1)}K`);
  console.log(`    绕组温度范围: ${Math.min(...p.winding_temps).toFixed(1)}°C ~ ${Math.max(...p.winding_temps).toFixed(1)}°C`);

  console.log('\n  2.2 GET /api/timeseries - 热点温度时间序列');
  const tsRes = await retryRequest('GET', 'http://localhost:3100/api/timeseries?limit=20');
  test('API返回状态码200', () => assert(tsRes.status === 200, `状态码${tsRes.status}`));
  const ts = tsRes.data;
  test('返回包含count和data字段', () => {
    assert(typeof ts.count === 'number', 'count字段缺失');
    assert(Array.isArray(ts.data), 'data不是数组');
  });
  test('时间序列数据点数量正确', () => {
    assert(ts.data.length === ts.count, 'count与实际数据长度不一致');
    assert(ts.data.length > 0, '时间序列无数据');
  });
  test('时间序列包含完整字段', () => {
    const first = ts.data[0];
    assert(typeof first.hot_spot_temp === 'number', '缺少hot_spot_temp');
    assert(typeof first.top_oil_temp === 'number', '缺少top_oil_temp');
    assert(typeof first.avg_winding_temp === 'number', '缺少avg_winding_temp');
    assert(typeof first.load_factor === 'number', '缺少load_factor');
    assert(typeof first.timestamp === 'string', '缺少timestamp');
  });
  console.log(`    获取到 ${ts.count} 个时间序列数据点`);
  if (ts.time_range) {
    console.log(`    时间范围: ${ts.time_range[0]} ~ ${ts.time_range[1]}`);
  }

  console.log('\n  2.3 GET /api/snapshots/:id/heatmap - 热力图数据');
  const heatRes = await retryRequest('GET', `http://localhost:3100/api/snapshots/${latestId}/heatmap`);
  test('API返回状态码200', () => assert(heatRes.status === 200, `状态码${heatRes.status}`));
  const h = heatRes.data;
  test('返回包含grid_size信息', () => {
    assert(h.grid_size && typeof h.grid_size === 'object', 'grid_size缺失');
    assert(typeof h.grid_size.radial === 'number', 'radial尺寸缺失');
    assert(typeof h.grid_size.height === 'number', 'height尺寸缺失');
  });
  test('返回包含2D热力图数据', () => {
    assert(Array.isArray(h.heatmap_data), 'heatmap_data不是数组');
    assert(h.heatmap_data.length === h.grid_size.radial, '径向尺寸不匹配');
    assert(h.heatmap_data[0].length === h.grid_size.height, '高度尺寸不匹配');
  });
  test('返回温度范围数据', () => {
    assert(typeof h.temp_min === 'number', 'temp_min缺失');
    assert(typeof h.temp_max === 'number', 'temp_max缺失');
    assert(h.temp_max > h.temp_min, '温度范围无效');
  });
  console.log(`    热力图网格: ${h.grid_size.radial}×${h.grid_size.height}`);
  console.log(`    温度范围: ${h.temp_min.toFixed(1)}°C ~ ${h.temp_max.toFixed(1)}°C`);

  console.log('\n  2.4 GET /api/load-guide - 负荷管理指南');
  const guideRes = await retryRequest('GET', 'http://localhost:3100/api/load-guide?hot_spot_temp=105&top_oil_temp=65&load_factor=1.2&ambient_temp=30');
  test('API返回状态码200', () => assert(guideRes.status === 200, `状态码${guideRes.status}`));
  const g = guideRes.data;
  test('返回包含当前运行状态', () => {
    assert(g.current_state && typeof g.current_state === 'object', 'current_state缺失');
    assert(g.current_state.hot_spot_temp === 105, '参数传递错误');
  });
  test('返回包含热极限值', () => {
    assert(g.thermal_limits && typeof g.thermal_limits === 'object', 'thermal_limits缺失');
    assert(g.thermal_limits.normal_hot_spot === 98, '正常热点限值错误');
    assert(g.thermal_limits.emergency_hot_spot === 120, '紧急热点限值错误');
  });
  test('返回包含风险评估', () => {
    assert(g.risk_assessment && typeof g.risk_assessment === 'object', 'risk_assessment缺失');
    assert(['low', 'medium', 'high'].includes(g.risk_assessment.hot_spot_risk), '风险等级无效');
    assert(typeof g.risk_assessment.aging_rate === 'number', '老化率缺失');
    assert(typeof g.risk_assessment.recommendation === 'string', '建议缺失');
  });
  test('返回包含负载能力评估', () => {
    assert(g.load_capability && typeof g.load_capability === 'object', 'load_capability缺失');
    assert(typeof g.load_capability.max_sustainable_load === 'number', '最大可持续负载缺失');
    assert(typeof g.load_capability.emergency_duration_hours === 'number', '紧急时长缺失');
  });
  test('返回包含冷却状态', () => {
    assert(g.cooling_status && typeof g.cooling_status === 'object', 'cooling_status缺失');
    assert(typeof g.cooling_status.viscosity_correction === 'number', '粘度修正缺失');
  });
  console.log(`    风险等级: ${g.risk_assessment.hot_spot_risk}`);
  console.log(`    建议: ${g.risk_assessment.recommendation}`);
  console.log(`    最大可持续负载: ${(g.load_capability.max_sustainable_load * 100).toFixed(1)}%`);
  console.log(`    紧急运行时长: ${g.load_capability.emergency_duration_hours}小时`);

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('测试组 3: 前端可视化文件检查');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  const indexHtml = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(__dirname, 'public', 'app.js'), 'utf8');
  const styleCss = fs.readFileSync(path.join(__dirname, 'public', 'style.css'), 'utf8');

  test('index.html 包含热力图Canvas', () => {
    assert(indexHtml.includes('id="heatmap-canvas"'), '缺少heatmap-canvas');
  });
  test('index.html 包含时间序列Canvas', () => {
    assert(indexHtml.includes('id="timeseries-canvas"'), '缺少timeseries-canvas');
  });
  test('index.html 包含颜色条Canvas', () => {
    assert(indexHtml.includes('id="colorbar"'), '缺少colorbar');
  });
  test('index.html 包含标签页切换', () => {
    assert(indexHtml.includes('data-tab="winding"'), '缺少winding标签');
    assert(indexHtml.includes('data-tab="heatmap"'), '缺少heatmap标签');
    assert(indexHtml.includes('data-tab="timeseries"'), '缺少timeseries标签');
  });
  test('index.html 包含负荷指南按钮', () => {
    assert(indexHtml.includes('btn-load-guide'), '缺少负荷指南按钮');
  });
  test('index.html 包含模态框', () => {
    assert(indexHtml.includes('id="modal"'), '缺少模态框');
  });

  test('app.js 包含tempToColor热力图配色函数', () => {
    assert(appJs.includes('tempToColor'), '缺少tempToColor函数');
  });
  test('app.js 包含drawHeatmap热力图绘制函数', () => {
    assert(appJs.includes('drawHeatmap'), '缺少drawHeatmap函数');
  });
  test('app.js 包含drawTimeSeries时间序列绘制函数', () => {
    assert(appJs.includes('drawTimeSeries'), '缺少drawTimeSeries函数');
  });
  test('app.js 包含initOilFlowParticles油流动画初始化', () => {
    assert(appJs.includes('initOilFlowParticles'), '缺少initOilFlowParticles函数');
  });
  test('app.js 包含updateOilFlowParticles油流更新函数', () => {
    assert(appJs.includes('updateOilFlowParticles'), '缺少updateOilFlowParticles函数');
  });
  test('app.js 包含drawOilFlowParticles油流绘制函数', () => {
    assert(appJs.includes('drawOilFlowParticles'), '缺少drawOilFlowParticles函数');
  });
  test('app.js 包含showLoadGuide负荷指南函数', () => {
    assert(appJs.includes('showLoadGuide'), '缺少showLoadGuide函数');
  });
  test('app.js 包含viewSnapshot快照查看函数', () => {
    assert(appJs.includes('viewSnapshot'), '缺少viewSnapshot函数');
  });
  test('app.js 包含switchTab标签切换函数', () => {
    assert(appJs.includes('switchTab'), '缺少switchTab函数');
  });
  test('app.js 包含updateTimeSeries时间序列更新', () => {
    assert(appJs.includes('updateTimeSeries'), '缺少updateTimeSeries函数');
  });
  test('app.js 包含drawAll统一绘制函数', () => {
    assert(appJs.includes('drawAll'), '缺少drawAll函数');
  });

  test('style.css 包含tab标签页样式', () => {
    assert(styleCss.includes('.tabs'), '缺少tabs样式');
    assert(styleCss.includes('.tab.active'), '缺少tab.active样式');
  });
  test('style.css 包含热力图图例样式', () => {
    assert(styleCss.includes('.heatmap-legend'), '缺少heatmap-legend样式');
  });
  test('style.css 包含时间序列图例样式', () => {
    assert(styleCss.includes('.ts-legend'), '缺少ts-legend样式');
  });
  test('style.css 包含模态框样式', () => {
    assert(styleCss.includes('.modal'), '缺少modal样式');
  });
  test('style.css 包含负荷指南面板样式', () => {
    assert(styleCss.includes('.guide-panel'), '缺少guide-panel样式');
  });

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('测试组 4: README文档完整性检查');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  const readme = fs.readFileSync(path.join(__dirname, 'README.md'), 'utf8');

  test('README 包含Docker部署说明', () => {
    assert(readme.includes('Docker'), '缺少Docker说明');
    assert(readme.includes('docker-compose'), '缺少docker-compose说明');
    assert(readme.includes('up -d'), '缺少启动命令');
  });
  test('README 包含API接口文档', () => {
    assert(readme.includes('API'), '缺少API接口文档');
    assert(readme.includes('timeseries'), '缺少timeseries接口文档');
    assert(readme.includes('profile'), '缺少profile接口文档');
    assert(readme.includes('load-guide'), '缺少load-guide接口文档');
  });
  test('README 包含变压器负荷管理指南', () => {
    assert(readme.includes('负荷') || readme.includes('负载'), '缺少负荷管理指南章节');
    assert(readme.includes('极限'), '缺少热极限值说明');
    assert(readme.includes('风险'), '缺少风险等级评估');
    assert(readme.includes('堵塞'), '缺少油道堵塞处理说明');
    assert(readme.includes('寿命'), '缺少绝缘寿命管理说明');
  });
  test('README 包含操作指南', () => {
    assert(readme.includes('操作') || readme.includes('使用'), '缺少操作指南章节');
    assert(readme.includes('仿真'), '缺少仿真说明');
    assert(readme.includes('故障'), '缺少故障模拟说明');
  });
  test('README 包含技术架构说明', () => {
    assert(readme.includes('架构'), '缺少技术架构章节');
    assert(readme.includes('耦合'), '缺少耦合算法说明');
  });
  test('README 包含参考标准说明', () => {
    assert(readme.includes('IEC'), '缺少IEC标准引用');
    assert(readme.includes('GB/T') || readme.includes('国家标准'), '缺少国家标准引用');
  });

  console.log('\n' + '='.repeat(70));
  console.log('测试总结');
  console.log('='.repeat(70));
  console.log(`  通过: ${passed}`);
  console.log(`  失败: ${failed}`);
  console.log(`  总计: ${passed + failed}`);
  console.log(`  通过率: ${((passed / (passed + failed)) * 100).toFixed(1)}%`);
  console.log('');

  if (failed === 0) {
    console.log('🎉 所有新功能测试通过！');
  } else {
    console.log(`⚠️  有 ${failed} 项测试失败，请检查`);
    process.exit(1);
  }
}

test().catch(e => {
  console.error('测试执行失败:', e);
  process.exit(1);
});
