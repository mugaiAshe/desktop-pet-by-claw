const { BrowserWindow, ipcMain } = require('electron');

/**
 * 简单的输入对话框
 * @param {BrowserWindow} parent - 父窗口
 * @param {string} title - 对话框标题
 * @param {string} message - 提示信息
 * @param {string} defaultValue - 默认值
 * @returns {Promise<string|null>} 用户输入的值，取消则返回 null
 */
function showInputDialog(parent, title, message, defaultValue = '') {
  return new Promise((resolve) => {
    const inputDialog = new BrowserWindow({
      parent: parent,
      modal: true,
      width: 400,
      height: 280,
      frame: true,
      resizable: false,
      alwaysOnTop: true,
      webPreferences: {
        nodeIntegration: true,
        contextIsolation: false
      }
    });

    const html = `
<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { 
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    padding: 25px; 
    background: #f5f5f5;
  }
  h3 { text-align: center; margin-bottom: 20px; color: #333; }
  .message { margin-bottom: 15px; color: #666; font-size: 14px; text-align: center; }
  .input-group { margin-bottom: 20px; }
  input { 
    width: 100%; 
    padding: 12px; 
    font-size: 16px; 
    border: 2px solid #ddd;
    border-radius: 6px;
    outline: none;
    transition: border-color 0.2s;
  }
  input:focus { border-color: #0078d4; }
  .buttons { display: flex; gap: 10px; justify-content: center; }
  button { 
    padding: 12px 35px; 
    font-size: 15px; 
    cursor: pointer;
    border: none;
    border-radius: 6px;
    transition: background 0.2s;
  }
  .btn-ok { background: #0078d4; color: white; }
  .btn-ok:hover { background: #005a9e; }
  .btn-cancel { background: #e0e0e0; color: #333; }
  .btn-cancel:hover { background: #d0d0d0; }
</style>
</head>
<body>
  <h3>${title}</h3>
  <div class="message">${message}</div>
  <div class="input-group">
    <input type="text" id="inputValue" value="${defaultValue}" autofocus>
  </div>
  <div class="buttons">
    <button class="btn-ok" onclick="onOk()">确定</button>
    <button class="btn-cancel" onclick="onCancel()">取消</button>
  </div>
  <script>
    const { ipcRenderer } = require('electron');
    
    function onOk() {
      // 允许空值（表示删除文本）
      const value = document.getElementById('inputValue').value;
      ipcRenderer.send('input-reply', value);
    }
    
    function onCancel() {
      ipcRenderer.send('input-reply', null);
    }
    
    document.getElementById('inputValue').addEventListener('keypress', (e) => {
      if (e.key === 'Enter') onOk();
    });
    
    // 页面加载完成后自动聚焦
    window.onload = () => {
      const input = document.getElementById('inputValue');
      input.focus();
      input.select();
    };
  </script>
</body>
</html>`;

    inputDialog.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    inputDialog.center();

    // 监听 IPC 回复
    const replyHandler = (event, value) => {
      inputDialog.destroy();
      resolve(value);
    };

    ipcMain.once('input-reply', replyHandler);

    // 窗口关闭时清理监听器
    inputDialog.on('closed', () => {
      ipcMain.removeListener('input-reply', replyHandler);
    });
  });
}

module.exports = showInputDialog;
