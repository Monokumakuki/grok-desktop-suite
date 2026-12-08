const api = window.grokSuite;
const buttons = [...document.querySelectorAll('button')];
const status = document.getElementById('status');
api.call('update-info').then(info => {
  if (info) document.getElementById('version').textContent = 'v' + info.current + ' → v' + info.version;
});
for (const button of buttons) {
  button.onclick = async () => {
    buttons.forEach(item => { item.disabled = true; });
    if (button.id === 'install') status.textContent = '正在下载并校验安装包…';
    try {
      const error = await api.call('update-choice', button.id);
      if (error) status.textContent = error;
    } catch {
      status.textContent = '更新操作失败，请重试。';
    } finally {
      buttons.forEach(item => { item.disabled = false; });
    }
  };
}
