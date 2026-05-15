const { app, BrowserWindow, Tray, Menu, ipcMain, Notification, dialog, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const PetManager = require('./pet-manager');
const showInputDialog = require('./simple-input');

const APP_VERSION = '1.9.6';

// Disable GPU hardware acceleration to prevent GPU process crashes on Linux
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-software-rasterizer');

// 设置启动日志文件（用于 Windows 调试）- 延迟初始化
let logPath = null;
let logInitialized = false;

function initLogPath() {
  if (logInitialized) return;
  try {
    logPath = path.join(app.getPath('userData'), 'startup.log');
    logInitialized = true;
  } catch (e) {
    logPath = path.join(__dirname, 'startup.log');
    logInitialized = true;
  }
}

function logToFile(message) {
  // 在 app 未初始化时，先初始化日志路径
  if (!logInitialized) {
    try {
      initLogPath();
    } catch (e) {
      // 如果仍然失败，使用临时路径
      logPath = path.join(__dirname, 'startup.log');
      logInitialized = true;
    }
  }
  
  if (!logPath) return; // 如果路径仍然无效，跳过日志
  
  try {
    const timestamp = new Date().toISOString();
    fs.appendFileSync(logPath, `[${timestamp}] ${message}\n`, 'utf-8');
  } catch (e) {
    // 忽略日志写入失败（避免 EPIPE 弹窗）
  }
}

// 捕获所有未处理的错误 - 避免无限弹窗
let errorDialogShown = false;

process.on('uncaughtException', (err) => {
  console.error('[UNCAUGHT EXCEPTION]', err.message);
  logToFile(`[UNCAUGHT EXCEPTION] ${err.message}`);
  
  // 只显示一次错误弹窗，避免无限循环
  if (!errorDialogShown && app.isReady()) {
    errorDialogShown = true;
    try {
      dialog.showErrorBox('意外错误', '发生了一个意外错误：\n' + err.message);
    } catch (e) {
      // 忽略弹窗失败
    }
  }
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('[UNHANDLED REJECTION]', reason);
  logToFile(`[UNHANDLED REJECTION] ${reason}`);
});
let mainWindow = null, tray = null, pomodoroTimer = null, pomodoroSeconds = 0;
let pomodoroPhase = 'idle'; // 'work' | 'rest' | 'idle'
let petManager = null;
let windowPosition = { x: 200, y: 200 };
let currentWindowSize = 'medium'; // 'small', 'medium', 'large'

console.log('\n========================================');
console.log('Desktop Pet - Li Haoran');
console.log('Version: v' + APP_VERSION);
console.log('========================================\n');

// 日志将在 app.whenReady() 后开始记录（避免 EPIPE 错误）

function initPetManager() {
  petManager = new PetManager();
  petManager.loadConfig();
  
  const currentPet = petManager.getCurrentPet();
  console.log('Current pet: ' + currentPet.name + ' (' + currentPet.type + ')');
}

function createWindow() {
  const currentPet = petManager.getCurrentPet();
  
  // 窗口尺寸配置
  const windowSizes = {
    small: { width: 150, height: 200, petSize: 80 },
    medium: { width: 200, height: 280, petSize: 120 },
    large: { width: 280, height: 380, petSize: 180 }
  };
  
  const size = windowSizes[currentWindowSize] || windowSizes.medium;
  
  mainWindow = new BrowserWindow({
    width: size.width,
    height: size.height,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: false,
    movable: false,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      // 禁用拖拽文件出窗口
      disableBlinkFeatures: 'HTMLDragAndDropAPI'
    }
  });
  
  mainWindow.setVisibleOnAllWorkspaces(true);
  
  // 使用绝对路径加载 index.html
  const indexPath = path.join(__dirname, 'index.html');
  logToFile('[WINDOW] Loading: ' + indexPath);
  logToFile('[WINDOW] File exists: ' + fs.existsSync(indexPath));
  
  // 传递路径信息到渲染进程
  mainWindow.webContents.on('did-finish-load', () => {
    logToFile('[WINDOW] Page loaded successfully');
    const userDataPath = app.getPath('userData');
    mainWindow.webContents.send('app-paths-ready', {
      appDir: __dirname,
      userDataPath: userDataPath
    });
    logToFile('[WINDOW] Paths sent to renderer: appDir=' + __dirname + ', userData=' + userDataPath);
  });
  
  mainWindow.loadFile(indexPath);
  
  mainWindow.webContents.on('did-fail-load', (event, code, desc) => {
    logToFile('[WINDOW] Page load failed: ' + code + ' - ' + desc);
    console.error('[WINDOW] Page load failed:', code, desc);
  });
  
  mainWindow.setPosition(windowPosition.x, windowPosition.y);
  mainWindow.setResizable(false);
  mainWindow.setMaximizable(false);
  mainWindow.setMinimizable(false);
  
  // Forward renderer console.log to main process terminal
  mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    console.log('[RENDERER]', message);
  });
  
  mainWindow.webContents.on('context-menu', (event, params) => {
    showContextMenu(params.x, params.y);
  });
  
  mainWindow.on('moved', () => {
    const [x, y] = mainWindow.getPosition();
    windowPosition = { x, y };
  });
  
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function createTray() {
  const iconPath = path.join(__dirname, 'resources', 'icon.png');
  logToFile('[TRAY] Icon path: ' + iconPath);
  logToFile('[TRAY] Icon exists: ' + fs.existsSync(iconPath));
  
  if (!fs.existsSync(iconPath)) {
    throw new Error('Icon file not found: ' + iconPath);
  }
  
  tray = new Tray(iconPath);
  
  updateTrayMenu();
  tray.setToolTip('桌面宠物 - 李浩然帝尊');
  
  tray.on('click', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
  
  console.log('Tray created');
  logToFile('[TRAY] Tray created successfully');
}

function updateTrayMenu() {
  const menu = Menu.buildFromTemplate(createContextMenuTemplate());
  tray.setContextMenu(menu);
}

function createContextMenuTemplate() {
  const currentPet = petManager.getCurrentPet();
  const petList = petManager.getPetList();
  
  // 检查状态是否有资源
  const hasResource = (stateName) => {
    const state = currentPet.states[stateName];
    if (!state) return false;
    
    // 默认宠物（pet_default）的默认状态：永远可用
    if (currentPet.id === 'pet_default' && (stateName === 'feed' || stateName === 'pet' || stateName === 'sleep')) {
      return true;
    }
    
    // 自定义宠物的状态：需要图片/视频
    return !!(state.image || state.video);
  };
  
  return [
    { label: `🐱 ${currentPet.name}`, enabled: false },
    { type: 'separator' },
    {
      label: `🍖 喂食${hasResource('feed') ? '' : ' (未设置)'}`,
      enabled: hasResource('feed'),
      click: () => {
        console.log('Feed');
        if (mainWindow && mainWindow.webContents) {
          mainWindow.webContents.send('interact', 'feed');
        }
      }
    },
    {
      label: `✋ 抚摸${hasResource('pet') ? '' : ' (未设置)'}`,
      enabled: hasResource('pet'),
      click: () => {
        console.log('Pet');
        if (mainWindow && mainWindow.webContents) {
          mainWindow.webContents.send('interact', 'pet');
        }
      }
    },
    {
      label: `💤 睡觉${hasResource('sleep') ? '' : ' (未设置)'}`,
      enabled: hasResource('sleep'),
      click: () => {
        console.log('Sleep');
        if (mainWindow && mainWindow.webContents) {
          mainWindow.webContents.send('interact', 'sleep');
        }
      }
    },
    // 添加自定义状态到主菜单（和Feed、Pet、Sleep并列）
    ...(petManager && petManager.config && petManager.config.customStates
      ? petManager.config.customStates
          .filter(s => !['idle', 'feed', 'pet', 'sleep'].includes(s))
          .map(stateName => {
            const state = currentPet.states[stateName];
            const hasResource = (state && (state.image || state.video));
            return {
              label: `🎭 ${stateName}${hasResource ? '' : ' (未设置)'}`,
              enabled: hasResource,
              click: () => {
                console.log('Custom state:', stateName);
                if (mainWindow && mainWindow.webContents) {
                  mainWindow.webContents.send('interact', stateName);
                }
              }
            };
          })
      : []),
    { type: 'separator' },
    {
      label: '🍅 番茄钟 25 分钟',
      click: () => startPomodoro(25)
    },
    {
      label: '☕ 休息 5 分钟',
      click: () => startPomodoro(5)
    },
    {
      label: '⏱️ 自定义番茄钟时间',
      click: () => showCustomPomodoroDialog()
    },
    {
      label: '🔔 选择自定义铃声',
      click: () => selectPomodoroAlarm()
    },
    {
      label: '⏹️ 提前结束计时',
      click: () => {
        if (pomodoroTimer) {
          // 强制结束番茄钟，触发结束逻辑
          pomodoroSeconds = 0;
        } else {
          // 如果没有运行番茄钟，只播放铃声测试
          playAlarmSound();
          dialog.showMessageBox(mainWindow, {
            type: 'info',
            title: '🔔 铃声测试',
            message: '铃声播放成功',
            detail: '系统声音和通知已测试',
            buttons: ['好的']
          });
        }
      }
    },
    { type: 'separator' },
    {
      label: '📏 窗口大小',
      submenu: [
        {
          label: '🔹 小 (150x200)',
          type: 'radio',
          checked: currentWindowSize === 'small',
          click: () => changeWindowSize('small')
        },
        {
          label: '🔸 中 (200x280)',
          type: 'radio',
          checked: currentWindowSize === 'medium',
          click: () => changeWindowSize('medium')
        },
        {
          label: '🔺 大 (280x380)',
          type: 'radio',
          checked: currentWindowSize === 'large',
          click: () => changeWindowSize('large')
        }
      ]
    },
    { type: 'separator' },
    {
      label: '⚙️ 宠物管理',
      submenu: [
        {
          label: '📋 选择宠物',
          submenu: petList.map(pet => ({
            label: `${pet.name} (${pet.type === 'css' ? '默认' : pet.type})`,
            type: 'radio',
            checked: pet.id === currentPet.id,
            click: () => {
              petManager.switchPet(pet.id);
              updateTrayMenu();
              if (mainWindow && mainWindow.webContents) {
                // 发送宠物切换消息，同时传递番茄钟状态
                mainWindow.webContents.send('pet-switched', {
                  isPomodoroActive: pomodoroTimer !== null,
                  pomodoroSeconds: pomodoroSeconds
                });
              }
              new Notification({
                title: '✅ 已切换',
                body: `已切换到 ${pet.name}`,
                silent: true
              }).show();
            }
          }))
        },
        { type: 'separator' },
        {
          label: '➕ 新建静态宠物',
          click: () => createNewPet('image')
        },
        {
          label: '➕ 新建动态宠物',
          click: () => createNewPet('video')
        },
        { type: 'separator' },
        {
          label: '📝 管理当前宠物状态',
          click: () => managePetStates()
        },
        {
          label: '➕ 自定义状态管理',
          click: () => manageCustomStates()
        },
        {
          label: '🗑️ 删除状态资源',
          click: () => deleteStateResource()
        },
        {
          label: '✏️ 重命名当前宠物',
          click: () => renameCurrentPet()
        },
        {
          label: '🗑️ 删除当前宠物',
          click: () => deleteCurrentPet()
        },
        { type: 'separator' },
        {
          label: '📝 编辑配置文件',
          click: () => editConfigFile()
        },
        {
          label: '🔄 重置为默认',
          click: () => resetToDefault()
        }
      ]
    },
    { type: 'separator' },
    {
      label: '显示/隐藏 (Ctrl+Alt+P)',
      click: () => {
        if (mainWindow) {
          if (mainWindow.isVisible()) {
            mainWindow.hide();
            console.log('Pet hidden (menu)');
          } else {
            mainWindow.show();
            mainWindow.focus();
            console.log('Pet shown (menu)');
          }
        }
      }
    },
    { type: 'separator' },
    {
      label: '退出',
      click: () => {
        app.isQuiting = true;
        app.quit();
      }
    }
  ];
}

// 创建新宠物
async function createNewPet(type) {
  try {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: `选择${type === 'image' ? '图片' : '视频'}作为默认状态`,
      filters: type === 'image' 
        ? [{ name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
        : [{ name: '视频文件', extensions: ['mp4', 'webm', 'ogg', 'mov', 'gif'] }],
      properties: ['openFile']
    });
    
    if (result.canceled || result.filePaths.length === 0) return;
    
    const resourcePath = result.filePaths[0];
    const petName = await showInputDialog(mainWindow, '给宠物命名', '请输入宠物名称：', '新宠物');
    
    if (!petName) return;
    
    console.log('Creating pet:', petName, 'Type:', type);
    
    // 创建宠物（会自动保存配置）
    const petId = petManager.createPet(petName, type, resourcePath);
    console.log('Pet created:', petId);
    
    // 切换到新宠物（会自动保存配置）
    const switched = petManager.switchPet(petId);
    console.log('Pet switched:', switched);
    
    // 强制重新加载配置，确保内存和文件同步
    petManager.loadConfig();
    const currentPet = petManager.getCurrentPet();
    console.log('Config synced, Current pet:', currentPet.id, currentPet.name, currentPet.type);
    console.log('idle state:', currentPet.states.idle);
    
    // 更新托盘菜单
    updateTrayMenu();
    
    // 延迟发送消息，确保配置已完全保存
    setTimeout(() => {
      if (mainWindow && mainWindow.webContents) {
        // 先发送 resources-updated 让渲染进程准备
        mainWindow.webContents.send('resources-updated');
        console.log('Sent resources-updated');
        
        // 然后发送 pet-switched 触发重新加载
        setTimeout(() => {
          mainWindow.webContents.send('pet-switched', {
            isPomodoroActive: pomodoroTimer !== null,
            pomodoroSeconds: pomodoroSeconds
          });
          console.log('Sent pet-switched');
        }, 100);
      }
    }, 100);
    
    new Notification({
      title: '✅ 创建成功',
      body: `${petName} 已创建并切换`,
      silent: true
    }).show();
    
  } catch (err) {
    console.error('Failed to create pet:', err);
  }
}


// Manage pet states
function managePetStates() {
  const currentPet = petManager.getCurrentPet();
  const states = [
    { name: '默认状态', key: 'idle', desc: '宠物的默认样子' },
    { name: '喂食状态', key: 'feed', desc: '喂食时的样子' },
    { name: '抚摸状态', key: 'pet', desc: '被抚摸时的样子' },
    { name: '睡觉状态', key: 'sleep', desc: '睡觉时的样子' }
  ];
  
  // 添加自定义状态
  const customStates = petManager.config.customStates || [];
  const customOnly = customStates.filter(s => !['idle', 'feed', 'pet', 'sleep'].includes(s));
  const customStateEntries = customOnly.map(key => ({ name: `自定义：${key}`, key, desc: '自定义状态' }));
  
  const allStates = [...states, ...customStateEntries];
  const buttons = [...allStates.map(s => s.name), '取消'];
  
  dialog.showMessageBox(mainWindow, {
    type: 'question',
    title: '选择状态',
    message: `${currentPet.name} - 选择要设置的状态：`,
    detail: '可以为每个状态设置不同的图片/视频',
    buttons: buttons
  }).then(result => {
    if (result.response === allStates.length) return;
    
    const state = allStates[result.response];
    const isCustom = customOnly.includes(state.key);
    const isDefaultPet = currentPet.id === 'pet_default';
    const isIdleState = state.key === 'idle';
    const isFeedPetSleepState = ['feed', 'pet', 'sleep'].includes(state.key);
    
    // idle 状态所有宠物都只能文本；默认宠物的 feed/pet/sleep 也只能文本
    const textOnly = isIdleState || (isDefaultPet && isFeedPetSleepState);
    
    if (textOnly) {
      // 只显示文本选项
      dialog.showMessageBox(mainWindow, {
        type: 'question',
        title: '设置文本',
        message: `${state.name} - 设置说话文本？`,
        detail: state.desc + '\n此状态不支持设置图片/视频',
        buttons: ['设置文本', '取消']
      }).then(textResult => {
        if (textResult.response === 1) return;
        
        const currentState = currentPet.states[state.key] || {};
        const existingText = currentState.text || '';
        
        showInputDialog(
          mainWindow,
          '设置状态文本',
          state.name + ' - 输入文本（留空则删除）：',
          existingText
        ).then(textValue => {
          if (textValue === null) return;
          
          if (textValue.trim() === '') {
            petManager.setStateText(currentPet.id, state.key, '');
            if (mainWindow && mainWindow.webContents) {
              mainWindow.webContents.send('resources-updated');
            }
            new Notification({
              title: '文本已删除',
              body: state.name + ' - 文本已清空',
              silent: true
            }).show();
          } else {
            petManager.setStateText(currentPet.id, state.key, textValue);
            if (mainWindow && mainWindow.webContents) {
              mainWindow.webContents.send('resources-updated');
            }
            new Notification({
              title: '文本已保存',
              body: state.name + ' - 文本：' + textValue,
              silent: true
            }).show();
          }
        });
      });
    } else {
      // 自定义宠物的 feed/pet/sleep 状态或自定义状态：显示图片/视频/文本选项
      dialog.showMessageBox(mainWindow, {
        type: 'question',
        title: '选择资源类型',
        message: `${state.name}使用什么类型的资源？`,
        detail: state.desc,
        buttons: ['图片', '视频', '文本', '取消']
      }).then(result2 => {
        if (result2.response === 3) return;
        
        const resourceType = result2.response;
        const isVideo = resourceType === 1;
        const isText = resourceType === 2;
        
        if (isText) {
          const currentState = currentPet.states[state.key] || {};
          const existingText = currentState.text || '';
          
          showInputDialog(
            mainWindow,
            '设置状态文本',
            state.name + ' - 输入文本（留空则删除）：',
            existingText
          ).then(textValue => {
            if (textValue === null) return;
            
            if (textValue.trim() === '') {
              petManager.setStateText(currentPet.id, state.key, '');
              if (mainWindow && mainWindow.webContents) {
                mainWindow.webContents.send('resources-updated');
              }
              new Notification({
                title: '文本已删除',
                body: state.name + ' - 文本已清空',
                silent: true
              }).show();
            } else {
              petManager.setStateText(currentPet.id, state.key, textValue);
              if (mainWindow && mainWindow.webContents) {
                mainWindow.webContents.send('resources-updated');
              }
              new Notification({
                title: '文本已保存',
                body: state.name + ' - 文本：' + textValue,
                silent: true
              }).show();
            }
          });
        } else {
          const filters = isVideo
            ? [{ name: '视频文件', extensions: ['mp4', 'webm', 'ogg', 'mov', 'gif'] }]
            : [{ name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'webp'] }];
          
          dialog.showOpenDialog(mainWindow, {
            title: `选择${state.name}的${isVideo ? '视频' : '图片'}`,
            filters: filters,
            properties: ['openFile']
          }).then(result3 => {
            if (!result3.canceled && result3.filePaths.length > 0) {
              const filePath = result3.filePaths[0];
              const defaultLoop = false;
              
              dialog.showMessageBox(mainWindow, {
                type: 'question',
                title: '选择播放模式',
                message: `${state.name} 如何播放？`,
                detail: '选择自定义状态的播放模式',
                buttons: ['播放一次', '循环播放'],
                defaultId: defaultLoop ? 1 : 0,
                cancelId: 1
              }).then(result4 => {
                const loop = result4.response === 1;
                petManager.setStateResource(currentPet.id, state.key, filePath, isVideo, loop);
                
                if (mainWindow && mainWindow.webContents) {
                  mainWindow.webContents.send('resources-updated');
                }
                
                new Notification({
                  title: '✅ 已设置',
                  body: `${state.name}的${isVideo ? '视频' : '图片'}已保存\n播放模式：${loop ? '循环播放' : '播放一次'}`,
                  silent: true
                }).show();
              });
            }
          });
        }
      });
    }
  });
}


// 重命名当前宠物
async function renameCurrentPet() {
  const currentPet = petManager.getCurrentPet();
  const newName = await showInputDialog(mainWindow, '宠物已重命名', '请输入新名称：', currentPet.name);
  
  if (!newName) return;
  
  petManager.renamePet(currentPet.id, newName);
  updateTrayMenu();
  
  new Notification({
    title: '✅ 已重命名',
    body: `宠物renamed to ${newName}`,
    silent: true
  }).show();
}

// 改变窗口大小
function changeWindowSize(size) {
  currentWindowSize = size;
  
  const sizes = {
    small: { width: 150, height: 200 },
    medium: { width: 200, height: 280 },
    large: { width: 280, height: 380 }
  };
  
  const newSize = sizes[size];
  
  if (mainWindow) {
    mainWindow.setSize(newSize.width, newSize.height);
    
    // 发送消息给渲染进程，更新 CSS 类名
    if (mainWindow.webContents) {
      mainWindow.webContents.send('window-size-changed', size);
    }
  }
  
  updateTrayMenu();
  
  new Notification({
    title: '✅ 已调整',
    body: `窗口大小已调整为 ${size === 'small' ? '小' : size === 'medium' ? '中' : '大'}`,
    silent: true
  }).show();
}

// 删除状态资源
function deleteStateResource() {
  // 先重新加载最新配置
  petManager.loadConfig();
  
  const currentPet = petManager.getCurrentPet();
  const states = currentPet.states;
  
  // 获取用户数据目录
  const userDataPath = app.getPath('userData');
  const path = require('path');
  
  // 获取有资源的状态
  const statesWithResources = Object.entries(states)
    .filter(([key, value]) => value.image || value.video)
    .map(([key, value]) => {
      const relativePath = value.image || value.video;
      // 将相对路径转换为绝对路径（用于删除文件）
      const absolutePath = path.isAbsolute(relativePath) 
        ? relativePath 
        : path.join(userDataPath, relativePath);
      
      return {
        key,
        name: getStateDisplayName(key),
        type: value.video ? '视频' : '图片',
        absolutePath: absolutePath,  // 绝对路径用于删除
        relativePath: relativePath   // 相对路径用于配置
      };
    });
  
  if (statesWithResources.length === 0) {
    dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: '提示',
      message: '当前宠物没有设置任何状态资源',
      detail: '请先为宠物设置图片或视频资源',
      buttons: ['好的']
    });
    return;
  }
  
  const buttons = [...statesWithResources.map(s => `${s.name} (${s.type})`), '取消'];
  
  dialog.showMessageBox(mainWindow, {
    type: 'question',
    title: '删除状态资源',
    message: `${currentPet.name} - Select state to delete资源：`,
    detail: '删除后可以重新设置',
    buttons: buttons
  }).then(result => {
    if (result.response === buttons.length - 1) return;
    
    const selectedState = statesWithResources[result.response];
    
    dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: '确认删除',
      message: `确定要删除 ${selectedState.name} 的${selectedState.type}吗？`,
      detail: '此操作不可撤销\n将同时删除保存的资源文件',
      buttons: ['删除', '取消'],
      cancelId: 1
    }).then(confirmResult => {
      if (confirmResult.response !== 0) return;
      
      const stateKey = selectedState.key;
      const absolutePath = selectedState.absolutePath;  // 绝对路径用于删除文件
      
      console.log('Deleting resource:', absolutePath);
      
      // 删除文件
      if (absolutePath && fs.existsSync(absolutePath)) {
        try {
          fs.unlinkSync(absolutePath);
          console.log('✅ 已删除 resource file:', absolutePath);
        } catch (err) {
          console.error('❌ Failed to delete file:', err);
          dialog.showErrorBox('删除失败', '无法删除文件：' + err.message);
          return;
        }
      } else {
        console.log('⚠️ File not found:', absolutePath);
      }
      
      // 清除状态资源（配置中保存相对路径，删除后归空）
      if (petManager.config.pets[currentPet.id]) {
        petManager.config.pets[currentPet.id].states[stateKey].image = '';
        petManager.config.pets[currentPet.id].states[stateKey].video = '';
        petManager.config.pets[currentPet.id].states[stateKey].loop = false;
        petManager.config.pets[currentPet.id].states[stateKey].aiGenerated = false;
        petManager.saveConfig();
        console.log('✅ Config updated for state:', stateKey);
      }
      
      if (mainWindow && mainWindow.webContents) {
        mainWindow.webContents.send('resources-updated');
        console.log('✅ Sent resources-updated to renderer');
      }
      
      new Notification({
        title: '✅ 已删除',
        body: `${selectedState.name} 的${selectedState.type}已删除\n资源文件已清理`,
        silent: true
      }).show();
    });
  });
}

// 获取状态显示名称
function getStateDisplayName(stateKey) {
  const names = {
    idle: '默认状态',
    feed: 'Feed状态',
    pet: 'Pet状态',
    sleep: 'Sleep状态'
  };
  return names[stateKey] || stateKey;
}

// 自定义状态管理
function manageCustomStates() {
  // 使用 petManager 获取配置（用户数据目录）
  const config = petManager.config;
  
  const buttons = ['➕ 添加新状态', '🗑️ 删除状态', '取消'];
  
  dialog.showMessageBox(mainWindow, {
    type: 'question',
    title: '自定义状态管理',
    message: '选择操作：',
    detail: `当前自定义状态：${config.customStates ? config.customStates.join(', ') : '无'}`,
    buttons: buttons
  }).then(result => {
    if (result.response === 2) return;
    
    if (result.response === 0) {
      // Added new state
      showInputDialog(mainWindow, '添加新状态', '请输入新状态名称（英文）：', 'custom')
        .then(stateName => {
          if (!stateName) return;
          
          stateName = stateName.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
          
          if (!stateName) {
            dialog.showErrorBox('错误', '状态名称只能包含字母、数字和下划线');
            return;
          }
          
          if (config.customStates && config.customStates.includes(stateName)) {
            dialog.showErrorBox('错误', `状态 "${stateName}" 已存在`);
            return;
          }
          
          if (!config.customStates) config.customStates = [];
          config.customStates.push(stateName);
          
          // 为所有宠物添加这个状态
          for (const petId in config.pets) {
            if (!config.pets[petId].states[stateName]) {
              config.pets[petId].states[stateName] = {
                image: '',
                video: '',
                aiGenerated: false
              };
            }
          }
          
          // 使用 petManager 保存配置
          petManager.saveConfig();
          console.log('Config saved, state added:', stateName);
          
          // 重新加载 petManager 配置
          petManager.loadConfig();
          console.log('petManager config reloaded');
          
          new Notification({
            title: '✅ 已添加',
            body: `状态 "${stateName}" 已添加`,
            silent: true
          }).show();
          
          if (mainWindow && mainWindow.webContents) {
            mainWindow.webContents.send('resources-updated');
            console.log('Sent resources-updated');
          }
          
          // 延迟更新菜单，确保配置已完全保存
          setTimeout(() => {
            updateTrayMenu();
            console.log('Menu updated, custom states:', petManager.config.customStates.join(', '));
          }, 200);
        });
    } else if (result.response === 1) {
      // 已删除 state
      if (!config.customStates || config.customStates.length <= 4) {
        dialog.showErrorBox('提示', '需要保留至少 4 个基础状态（idle、feed、pet、sleep）');
        return;
      }
      
      const customOnly = config.customStates.filter(s => !['idle', 'feed', 'pet', 'sleep'].includes(s));
      const buttons = [...customOnly, '取消'];
      
      dialog.showMessageBox(mainWindow, {
        type: 'question',
        title: '删除状态',
        message: '选择要删除的状态：',
        detail: '只能删除自定义状态\n将同时删除所有宠物的该状态资源文件',
        buttons: buttons
      }).then(delResult => {
        if (delResult.response === buttons.length - 1) return;
        
        const stateToDelete = customOnly[delResult.response];
        
        // 先删除所有宠物的该状态资源文件
        for (const petId in config.pets) {
          const state = config.pets[petId].states[stateToDelete];
          if (state) {
            const resourcePath = state.image || state.video;
            if (resourcePath && fs.existsSync(resourcePath)) {
              try {
                fs.unlinkSync(resourcePath);
                console.log(` 已删除 resource file${resourcePath}`);
              } catch (err) {
                console.error(` Failed to delete file ${resourcePath}:`, err);
              }
            }
            // 已删除 state配置
            delete config.pets[petId].states[stateToDelete];
          }
        }
        
        // 从自定义状态列表中删除
        config.customStates = config.customStates.filter(s => s !== stateToDelete);
        
        // 使用 petManager 保存配置
        petManager.saveConfig();
        console.log('Config saved, state deleted:', stateToDelete);
        
        // 重新加载 petManager 配置
        petManager.loadConfig();
        console.log('petManager config reloaded');
        
        new Notification({
          title: '✅ 已删除',
          body: `状态 "${stateToDelete}" 已删除\n所有资源文件已清理`,
          silent: true
        }).show();
        
        if (mainWindow && mainWindow.webContents) {
          mainWindow.webContents.send('resources-updated');
          console.log('Sent resources-updated');
        }
        
        // 延迟更新菜单，确保配置已完全保存
        setTimeout(() => {
          updateTrayMenu();
          console.log('Menu updated, custom states:', petManager.config.customStates.join(', '));
        }, 200);
      });
    }
  });
}

function showContextMenu(mouseX, mouseY) {
  const menu = Menu.buildFromTemplate(createContextMenuTemplate());
  menu.popup({ x: Math.floor(mouseX), y: Math.floor(mouseY) });
}

function playAlarmSound() {
  try {
    const userDataPath = app.getPath('userData');
    const alarmSound = petManager.config.pomodoroAlarmSound;
    
    // If custom alarm exists, play custom audio
    if (alarmSound && alarmSound.trim()) {
      const alarmPath = path.join(userDataPath, alarmSound);
      
      if (fs.existsSync(alarmPath)) {
        // Play in renderer using file:// protocol
        if (mainWindow && mainWindow.webContents) {
          mainWindow.webContents.send('play-custom-alarm', alarmPath);
          console.log('Playing custom alarm:', alarmPath);
          return;
        }
      } else {
        console.log('Custom alarm file not found:', alarmPath);
      }
    }
    
    // No custom alarm, use system sound
    // 方法 1: 使用系统蜂鸣声
    const { exec } = require('child_process');
    
    // Windows
    if (process.platform === 'win32') {
      exec('powershell -c "[Console]::Beep(800, 500); [Console]::Beep(1000, 500)"', (err) => {
        if (err) console.log('Beep failed:', err);
      });
    } else {
      // Linux/Mac
      exec('echo -e "\\a"', (err) => {
        if (err) {
          try {
            exec('aplay -q /usr/share/sounds/alsa/Front_Center.wav 2>/dev/null || true');
          } catch(e) {}
        }
      });
    }
    
    // 方法 2: 使用 Electron 通知（会播放系统提示音）
    new Notification({ 
      title: '🔔 铃声试听', 
      body: '番茄钟结束时会播放此声音',
      silent: false,
      urgency: 'normal'
    }).show();
    
    console.log('Alarm sound played');
  } catch(e) {
    console.log('Play sound failed:', e.message);
  }
}

function startPomodoro(minutes, isAutoRest = false) {
  if (pomodoroTimer) {
    clearInterval(pomodoroTimer);
    pomodoroTimer = null;
  }
  
  pomodoroSeconds = minutes * 60;
  
  // Set phase
  if (isAutoRest) {
    pomodoroPhase = 'rest';
    console.log('Rest mode started: ' + formatTime(pomodoroSeconds));
  } else {
    pomodoroPhase = 'work';
    console.log('Pomodoro started: ' + formatTime(pomodoroSeconds));
  }
  
  if (mainWindow && mainWindow.webContents) {
    mainWindow.webContents.send('pomodoro-start', minutes);
    mainWindow.webContents.send('pomodoro-tick', formatTime(pomodoroSeconds));
  }
  
  pomodoroTimer = setInterval(() => {
    pomodoroSeconds--;
    
    if (mainWindow && mainWindow.webContents) {
      // 防止显示负数时间
      const displaySeconds = Math.max(0, pomodoroSeconds);
      const timeStr = formatTime(displaySeconds);
      
      if (pomodoroSeconds % 60 === 0 && pomodoroSeconds > 0) {
        console.log('Countdown: ' + timeStr);
      }
      mainWindow.webContents.send('pomodoro-tick', timeStr);
    }
    
    if (pomodoroSeconds <= 0) {
      console.log('Countdown finished');
      clearInterval(pomodoroTimer);
      pomodoroTimer = null;
      
      // 播放铃声
      playAlarmSound();
      
      if (mainWindow && mainWindow.webContents) {
        mainWindow.webContents.send('pomodoro-finish');
      }
      
      // 获取自定义时间配置
      const restTime = petManager.config.pomodoroRestTime || 5;
      
      // 根据阶段判断（而不是 minutes 值）
      if (pomodoroPhase === 'work') {
        // 工作结束，显示弹窗 + 自动进入休息
        let restStarted = false;
        
        // 系统通知
        new Notification({ 
          title: '🍅 工作完成', 
          body: `☕ 2 秒后自动进入${restTime}分钟休息...`,
          silent: false
        }).show();
        
        // 2 秒后自动进入休息
        const autoRestTimer = setTimeout(() => {
          if (!restStarted) {
            restStarted = true;
            console.log('AUTO Rest mode started: ' + restTime + 'min');
            startPomodoro(restTime, true);
          }
        }, 2000);
        
        // 显示 HTML 提示框（5 秒自动消失）
        if (mainWindow && mainWindow.webContents) {
          mainWindow.webContents.send('show-pomodoro-toast');
          
          // Listen for user click on toast (enter rest immediately)
          ipcMain.once('pomodoro-toast-clicked', () => {
            clearTimeout(autoRestTimer);
            if (!restStarted) {
              restStarted = true;
              console.log('MANUAL User clicked, rest mode started: ' + restTime + 'min');
              startPomodoro(restTime, true);
            }
          });
        }
        
      } else if (pomodoroPhase === 'rest') {
        // 休息结束，显示提示框
        if (mainWindow && mainWindow.webContents) {
          mainWindow.webContents.send('show-pomodoro-toast', {
            title: '☕ 休息结束',
            message: '休息好了吗？',
            submessage: '💪 准备好开始新的番茄钟了吗？'
          });
        }
        
        // 系统通知
        new Notification({ 
          title: '☕ 休息结束', 
          body: '🍅 准备好开始新的工作了吗？',
          silent: false
        }).show();
        
        console.log('Rest finished, waiting for manual start');
      }
    }
  }, 1000);
}

function stopPomodoro() {
  if (pomodoroTimer) {
    clearInterval(pomodoroTimer);
    pomodoroTimer = null;
    pomodoroPhase = 'idle';
    console.log('Pomodoro stopped');
  }
  if (mainWindow && mainWindow.webContents) {
    mainWindow.webContents.send('pomodoro-stop');
  }
}

// 自定义番茄钟时间对话框
async function showCustomPomodoroDialog() {
  // 第一步：询问工作时间
  const workMinutes = await showInputDialog(
    mainWindow,
    '自定义番茄钟时间',
    '请输入工作时长（分钟）：',
    '25'
  );
  
  if (!workMinutes) return; // 用户取消
  
  const workMins = parseInt(workMinutes);
  if (isNaN(workMins) || workMins <= 0) {
    dialog.showMessageBox(mainWindow, {
      type: 'error',
      title: '输入无效',
      message: '请输入一个大于 0 的数字',
      buttons: ['好的']
    });
    return;
  }
  
  // 第二步：询问休息时间
  const restMinutes = await showInputDialog(
    mainWindow,
    '自定义休息时间',
    '请输入休息时长（分钟）：',
    '5'
  );
  
  if (!restMinutes) return; // 用户取消
  
  const restMins = parseInt(restMinutes);
  if (isNaN(restMins) || restMins <= 0) {
    dialog.showMessageBox(mainWindow, {
      type: 'error',
      title: '输入无效',
      message: '请输入一个大于 0 的数字',
      buttons: ['好的']
    });
    return;
  }
  
  // 保存自定义时间到配置文件
  const currentConfig = petManager.config;
  currentConfig.pomodoroWorkTime = workMins;
  currentConfig.pomodoroRestTime = restMins;
  petManager.saveConfig();
  
  console.log(`Custom pomodoro set: Work ${workMins}min, Rest ${restMins}min`);
  
  // 启动自定义番茄钟
  startPomodoro(workMins);
  
  new Notification({
    title: '自定义番茄钟已启动',
    body: `工作：${workMins}分钟 | 休息：${restMins}分钟`,
    silent: true
  }).show();
}

// 选择自定义铃声
async function selectPomodoroAlarm() {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '选择番茄钟铃声',
    filters: [
      { name: 'Audio Files', extensions: ['mp3', 'wav', 'ogg', 'm4a', 'aac'] },
      { name: 'All Files', extensions: ['*'] }
    ],
    properties: ['openFile']
  });
  
  if (result.canceled || result.filePaths.length === 0) {
    return;
  }
  
  const selectedPath = result.filePaths[0];
  
  // 复制铃声文件到用户数据目录
  const userDataPath = app.getPath('userData');
  const alarmFileName = path.basename(selectedPath);
  const alarmDestPath = path.join(userDataPath, alarmFileName);
  
  try {
    fs.copyFileSync(selectedPath, alarmDestPath);
    
    // 保存相对路径到配置
    const currentConfig = petManager.config;
    currentConfig.pomodoroAlarmSound = alarmFileName;
    petManager.saveConfig();
    
    // 试听铃声
    playAlarmSound();
    
    new Notification({
      title: '✅ 铃声已设置',
      body: '番茄钟完成时会播放此声音',
      silent: true
    }).show();
    
    console.log('Pomodoro alarm set:', alarmFileName);
  } catch (e) {
    console.error('Failed to copy alarm sound:', e);
    dialog.showErrorBox('错误', '音频文件复制失败');
  }
}

function formatTime(s) {
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

// 重置为默认
function resetToDefault() {
  dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: '确认重置',
    message: '确定要重置为默认配置吗？',
    detail: '这将删除所有自定义宠物和资源文件，仅保留默认的咪咪（CSS 宠物）\n自定义状态列表将保留\n此操作不可撤销！',
    buttons: ['重置', '取消'],
    cancelId: 1
  }).then(result => {
    if (result.response !== 0) return;
    
    const userDataPath = app.getPath('userData');
    const configPath = path.join(userDataPath, 'pet-config.json');
    const petsDir = path.join(userDataPath, 'pets');
    
    // 先读取当前配置，保留 customStates
    let currentConfig = null;
    try {
      currentConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch (e) {
      console.error('Failed to read config:', e);
    }
    
    // 保留用户的自定义状态列表
    const preservedCustomStates = (currentConfig && currentConfig.customStates) 
      ? currentConfig.customStates 
      : ['idle', 'feed', 'pet', 'sleep'];
    
    // 先删除所有非默认宠物的资源文件（用户数据目录）
    if (fs.existsSync(petsDir)) {
      const items = fs.readdirSync(petsDir);
      items.forEach(item => {
        const itemPath = path.join(petsDir, item);
        if (fs.statSync(itemPath).isDirectory() && item !== 'pet_default') {
          try {
            fs.rmSync(itemPath, { recursive: true, force: true });
            console.log(' 已删除:', itemPath);
          } catch (err) {
            console.error(' Failed to delete resource directory:', itemPath, err);
          }
        }
      });
    }
    
    // 创建新配置，保留 customStates
    const defaultConfig = {
      currentPetId: 'pet_default',
      customStates: preservedCustomStates,
      windowSize: 'medium',
      window: {
        width: 200,
        height: 280
      },
      pets: {
        pet_default: {
          id: 'pet_default',
          name: 'Mimi',
          type: 'css',
          createdAt: new Date().toISOString(),
          states: (function() {
            // 为所有状态（包括自定义状态）初始化配置
            const states = {};
            preservedCustomStates.forEach(key => {
              states[key] = { image: '', video: '', aiGenerated: false };
            });
            return states;
          })()
        }
      }
    };
    
    fs.writeFileSync(configPath, JSON.stringify(defaultConfig, null, 2));
    console.log('Config reset, preserved custom states:', preservedCustomStates.join(', '));
    
    // 重新加载配置
    petManager.loadConfig();
    
    // 重启窗口（完全重启，确保渲染进程重新初始化）
    if (mainWindow) {
      mainWindow.destroy();
      mainWindow = null;
    }
    
    // 延迟创建窗口，确保清理完成
    setTimeout(() => {
      createWindow();
      updateTrayMenu();
      console.log(' Window restarted');
    }, 500);
    
    new Notification({
      title: '✅ 已重置',
      body: '配置已重置为默认\n所有自定义宠物和资源已删除\n自定义状态列表已保留',
      silent: true
    }).show();
  });
}

// 从菜单删除宠物
function deletePetFromMenu() {
  const currentPet = petManager.getCurrentPet();
  
  // Cannot delete default pet
  if (currentPet.id === 'pet_default') {
    dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: '无法删除',
      message: '无法删除默认宠物',
      detail: 'pet_default 是默认宠物，无法删除',
      buttons: ['好的']
    });
    return;
  }
  
  deleteCurrentPet();
}

// 编辑配置文件
function editConfigFile() {
  const configPath = path.join(__dirname, 'pet-config.json');
  
  try {
    // 使用默认文本编辑器打开
    const { exec } = require('child_process');
    
    if (process.platform === 'win32') {
      exec(`notepad "${configPath}"`);
    } else if (process.platform === 'darwin') {
      exec(`open -a TextEdit "${configPath}"`);
    } else {
      exec(`xdg-open "${configPath}"`);
    }
    
    console.log('Config file opened:', configPath);
  } catch (e) {
    dialog.showErrorBox('错误', '无法Opened config file：' + e.message);
  }
}

// 删除当前宠物
function deleteCurrentPet() {
  const currentPet = petManager.getCurrentPet();
  
  // Cannot delete default pet
  if (currentPet.id === 'pet_default') {
    dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: '无法删除',
      message: '无法删除默认宠物',
      detail: 'pet_default 是默认宠物，无法删除',
      buttons: ['好的']
    });
    return;
  }
  
  dialog.showMessageBox(mainWindow, {
    type: 'warning',
    title: '确认删除',
    message: `Confirm delete pet "${currentPet.name}" 吗？`,
    detail: '此操作不可撤销\nWill switch to default pet after delete',
    buttons: ['删除', '取消'],
    cancelId: 1
  }).then(result => {
    if (result.response !== 0) return;
    
    const petId = currentPet.id;
    
    // 删除宠物
    if (petManager.deletePet(petId)) {
      // 切换到默认宠物
      petManager.switchPet('pet_default');
      updateTrayMenu();
      
      if (mainWindow && mainWindow.webContents) {
        mainWindow.webContents.send('pet-switched', {
          isPomodoroActive: pomodoroTimer !== null,
          pomodoroSeconds: pomodoroSeconds
        });
      }
      
      new Notification({
        title: '✅ 已删除',
        body: `宠物 "${currentPet.name}" 已删除\n已切换到默认宠物`,
        silent: true
      }).show();
    } else {
      dialog.showErrorBox('错误', 'Failed to delete pet');
    }
  });
}

app.whenReady().then(() => {
  // 初始化日志路径（app 已准备好）
  initLogPath();
  
  console.log('[STARTUP] App ready, initializing...');
  logToFile('[STARTUP] App ready');
  
  try {
    initPetManager();
    console.log('[STARTUP] Pet manager initialized');
    logToFile('[STARTUP] Pet manager initialized');
  } catch (e) {
    console.error('[STARTUP ERROR] initPetManager failed:', e.message, e.stack);
    logToFile('[STARTUP ERROR] initPetManager: ' + e.message + '\n' + e.stack);
    dialog.showErrorBox('Startup Error', 'Failed to initialize pet manager:\n' + e.message);
    app.quit();
    return;
  }
  
  try {
    createWindow();
    console.log('[STARTUP] Window created');
    logToFile('[STARTUP] Window created');
  } catch (e) {
    console.error('[STARTUP ERROR] createWindow failed:', e.message, e.stack);
    logToFile('[STARTUP ERROR] createWindow: ' + e.message + '\n' + e.stack);
    dialog.showErrorBox('Startup Error', 'Failed to create window:\n' + e.message);
    app.quit();
    return;
  }
  
  try {
    createTray();
    console.log('[STARTUP] Tray created');
    logToFile('[STARTUP] Tray created');
  } catch (e) {
    console.error('[STARTUP ERROR] createTray failed:', e.message, e.stack);
    logToFile('[STARTUP ERROR] createTray: ' + e.message + '\n' + e.stack);
    dialog.showErrorBox('Startup Error', 'Failed to create tray:\n' + e.message);
    app.quit();
    return;
  }
  
  // 等待窗口创建完成后再注册快捷键
  setTimeout(() => {
    try {
      registerShortcuts();
      console.log('[STARTUP] Shortcuts registered');
      logToFile('[STARTUP] Shortcuts registered');
    } catch (e) {
      console.error('[STARTUP ERROR] registerShortcuts failed:', e.message);
      logToFile('[STARTUP ERROR] registerShortcuts: ' + e.message);
    }
  }, 500);
  
  const startupMsg = '\n========================================\nDesktop Pet - Li Haoran\nVersion: v' + APP_VERSION + '\n========================================\nTip: Left-click drag pet, Right-click open menu\nPomodoro: Pet will show timer below\nPet Management: Right-click menu -> Pet Management\nKeyboard Shortcuts:\n  Ctrl+Alt+P - Show/Hide pet\n  Ctrl+Alt+R - Restart app\n========================================\n';
  console.log(startupMsg);
  logToFile(startupMsg);
}).catch(err => {
  console.error('[FATAL ERROR] App startup failed:', err.message, err.stack);
  logToFile('[FATAL ERROR] ' + err.message + '\n' + err.stack);
  dialog.showErrorBox('Fatal Error', 'App failed to start:\n' + err.message);
  app.quit();
});

// IPC 处理
ipcMain.handle('get-window-position', () => {
  if (mainWindow) {
    const [x, y] = mainWindow.getPosition();
    return { x, y };
  }
  return windowPosition;
});

ipcMain.on('set-window-position', (event, x, y) => {
  if (mainWindow) {
    mainWindow.setPosition(Math.round(x), Math.round(y));
  }
});

ipcMain.handle('get-resource-config', () => {
  if (petManager) {
    const currentPetId = petManager.config.currentPetId;
    const currentPet = petManager.getCurrentPet();
    logToFile('[CONFIG] Current pet ID: ' + currentPetId);
    logToFile('[CONFIG] Current pet exists: ' + (currentPet ? 'yes' : 'no'));
    if (currentPet) {
      logToFile('[CONFIG] Current pet type: ' + currentPet.type);
    }
    return {
      pet: currentPet,
      states: currentPet.states,
      petType: currentPet.type,
      customStates: petManager.config.customStates || ['idle', 'feed', 'pet', 'sleep']
    };
  }
  logToFile('[CONFIG] PetManager is null');
  return null;
});

ipcMain.on('interact', (event, action) => {
  if (mainWindow && mainWindow.webContents) {
    mainWindow.webContents.send('interact', action);
  }
});

ipcMain.on('pomodoro-start', (event, minutes) => {
  startPomodoro(minutes);
});

ipcMain.on('pomodoro-stop', () => {
  stopPomodoro();
});

ipcMain.on('close-app', () => {
  app.isQuiting = true;
  app.quit();
});

app.on('window-all-closed', (e) => {
  if (!app.isQuiting) {
    e.preventDefault();
    if (mainWindow) mainWindow.hide();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

app.on('will-quit', () => {
  // 注销所有快捷键
  globalShortcut.unregisterAll();
  
  if (pomodoroTimer) {
    clearInterval(pomodoroTimer);
  }
});

// Register global shortcuts
function registerShortcuts() {
  // Ctrl+Alt+P - Show/Hide pet
  const retShowHide = globalShortcut.register('CommandOrControl+Alt+P', () => {
    if (mainWindow) {
      if (mainWindow.isVisible()) {
        mainWindow.hide();
        console.log('Pet hidden');
      } else {
        mainWindow.show();
        mainWindow.focus();
        console.log('Pet shown');
      }
    }
  });
  
  // Ctrl+Alt+R - Restart app
  const retRestart = globalShortcut.register('CommandOrControl+Alt+R', () => {
    console.log('App restarting...');
    app.relaunch();
    app.exit();
  });
  
  if (!retShowHide) {
    console.log('Show/Hide shortcut registration failed');
  } else {
    console.log('Show/Hide shortcut registered: Ctrl+Alt+P');
  }
  
  if (!retRestart) {
    console.log('Restart shortcut registration failed');
  } else {
    console.log('Restart shortcut registered: Ctrl+Alt+R');
  }
}
