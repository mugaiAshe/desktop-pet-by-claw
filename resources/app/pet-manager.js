const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { v4: uuidv4 } = require('crypto');

// 使用用户数据目录保存配置（跨平台兼容）
const userDataPath = app.getPath('userData');
const CONFIG_FILE = path.join(userDataPath, 'pet-config.json');
const PETS_DIR = path.join(userDataPath, 'pets');

class PetManager {
  constructor() {
    this.config = null;
    this.ensurePetsDir();
    this.migrateConfigFromAppDir();
  }

  // 迁移旧配置文件（从程序目录到用户数据目录）
  migrateConfigFromAppDir() {
    const oldConfigFile = path.join(__dirname, 'pet-config.json.default');
    const oldPetsDir = path.join(__dirname, 'pets');
    
    // 如果用户数据目录没有配置，但程序目录有配置，则迁移
    if (!fs.existsSync(CONFIG_FILE) && fs.existsSync(oldConfigFile)) {
      try {
        console.log('Migrating config from app dir to user data dir');
        // 复制配置文件
        fs.copyFileSync(oldConfigFile, CONFIG_FILE);
        
        // 复制 pets 目录（如果存在）
        if (fs.existsSync(oldPetsDir)) {
          this.copyDirRecursive(oldPetsDir, PETS_DIR);
          console.log('Pets directory migrated');
        }
        
        console.log('Config migrated successfully');
      } catch (e) {
        console.error('Failed to migrate config:', e.message);
      }
    } else if (!fs.existsSync(CONFIG_FILE)) {
      // 如果程序目录也没有配置，创建默认配置
      console.log('No config found, creating default config');
      this.config = this.getDefaultConfig();
      this.saveConfig();
    }
  }

  // 递归复制目录
  copyDirRecursive(src, dest) {
    if (!fs.existsSync(dest)) {
      fs.mkdirSync(dest, { recursive: true });
    }
    const entries = fs.readdirSync(src, { withFileTypes: true });
    for (const entry of entries) {
      const srcPath = path.join(src, entry.name);
      const destPath = path.join(dest, entry.name);
      if (entry.isDirectory()) {
        this.copyDirRecursive(srcPath, destPath);
      } else {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  }

  ensurePetsDir() {
    if (!fs.existsSync(PETS_DIR)) {
      fs.mkdirSync(PETS_DIR, { recursive: true });
      console.log('Creating pet directory:', PETS_DIR);
    }
  }

  // 复制资源文件到 pets 目录
  copyResourceToPetsDir(sourcePath, petId, stateKey, isVideo) {
    try {
      const ext = path.extname(sourcePath);
      const fileName = `${stateKey}${ext}`;
      const petDir = path.join(PETS_DIR, petId);
      
      if (!fs.existsSync(petDir)) {
        fs.mkdirSync(petDir, { recursive: true });
      }
      
      const destPath = path.join(petDir, fileName);
      fs.copyFileSync(sourcePath, destPath);
      
      // 同时复制到程序目录的 pets 目录（用于跨设备同步）
      const appPetsDir = path.join(__dirname, 'pets');
      const appPetDir = path.join(appPetsDir, petId);
      try {
        if (!fs.existsSync(appPetDir)) {
          fs.mkdirSync(appPetDir, { recursive: true });
        }
        const appDestPath = path.join(appPetDir, fileName);
        fs.copyFileSync(sourcePath, appDestPath);
        console.log('Resource backup saved:', appDestPath);
      } catch (backupErr) {
        // 程序目录可能是只读的，忽略错误
        console.log('Resource backup skipped (read-only app dir)');
      }
      
      // 返回相对路径（相对于用户数据目录 PETS_DIR）
      // 这样在不同电脑上都能正确加载
      const relativePath = path.join('pets', petId, fileName);
      console.log('Resource copied to:', relativePath);
      console.log('Full path:', destPath);
      return relativePath;
    } catch (e) {
      console.error('Failed to copy resource:', e);
      return null;
    }
  }

  // 删除宠物的资源文件
  deletePetResources(petId) {
    try {
      const petDir = path.join(PETS_DIR, petId);
      if (fs.existsSync(petDir)) {
        fs.rmSync(petDir, { recursive: true, force: true });
        console.log('Deleted pet resource directory:', petDir);
      }
    } catch (e) {
      console.error('Failed to delete resource:', e);
    }
  }

  loadConfig() {
    try {
      if (fs.existsSync(CONFIG_FILE)) {
        this.config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
        console.log('Config loaded');
        
        // 向后兼容：如果配置中没有 customStates，添加默认值
        if (!this.config.customStates || !Array.isArray(this.config.customStates)) {
          console.log('Config missing customStates, adding default');
          this.config.customStates = ['idle', 'feed', 'pet', 'sleep'];
          this.saveConfig();
        }
      } else {
        this.config = this.getDefaultConfig();
        this.saveConfig();
        console.log('Default config created');
      }
      return this.config;
    } catch (e) {
      console.error('Failed to load config:', e);
      this.config = this.getDefaultConfig();
      return this.config;
    }
  }

  getDefaultConfig() {
    return {
      currentPetId: 'pet_default',
      pomodoroWorkTime: 25,
      pomodoroRestTime: 5,
      pomodoroAlarmSound: '', // 自定义铃声路径（空=使用系统提示音）
      customStates: ['idle', 'feed', 'pet', 'sleep'], // 自定义状态列表
      pets: {
        'pet_default': {
          id: 'pet_default',
          name: 'Mimi',
          type: 'css',
          createdAt: new Date().toISOString(),
          states: {
            idle: { image: '', video: '', text: '', aiGenerated: false },
            feed: { image: '', video: '', text: '', aiGenerated: false },
            pet: { image: '', video: '', text: '', aiGenerated: false },
            sleep: { image: '', video: '', text: '', aiGenerated: false }
          }
        }
      }
    };
  }

  saveConfig() {
    try {
      // 保存到用户数据目录
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(this.config, null, 2), 'utf-8');
      console.log('Config saved:', CONFIG_FILE);
      
      // 同时保存副本到程序目录（用于跨设备同步）
      const defaultConfigFile = path.join(__dirname, 'pet-config.json.default');
      try {
        fs.writeFileSync(defaultConfigFile, JSON.stringify(this.config, null, 2), 'utf-8');
        console.log('Config backup saved:', defaultConfigFile);
      } catch (backupErr) {
        // 程序目录可能是只读的（打包后），忽略错误
        console.log('Config backup skipped (read-only app dir)');
      }
      
      return true;
    } catch (e) {
      console.error('Failed to save config:', e);
      return false;
    }
  }

  // 获取当前宠物
  getCurrentPet() {
    return this.config.pets[this.config.currentPetId];
  }

  // 获取所有宠物列表
  getPetList() {
    return Object.values(this.config.pets).map(pet => ({
      id: pet.id,
      name: pet.name,
      type: pet.type
    }));
  }

  // 创建新宠物
  createPet(name, type, idleResource) {
    const petId = `pet_${Date.now()}`;
    
    // 复制资源文件到 pets 目录
    const localPath = this.copyResourceToPetsDir(idleResource, petId, 'idle', type === 'video');
    
    // 获取自定义状态列表
    const customStates = this.config.customStates || ['idle', 'feed', 'pet', 'sleep'];
    
    // 初始化所有状态（包括自定义状态）
    const states = {};
    customStates.forEach(stateKey => {
      states[stateKey] = { image: '', video: '', text: '', aiGenerated: false };
    });
    
    // 设置 idle 状态的资源
    if (type === 'image' && localPath) {
      states.idle.image = localPath;
    } else if (type === 'video' && localPath) {
      states.idle.video = localPath;
    }
    
    const pet = {
      id: petId,
      name: name || '新宠物',
      type: type,
      createdAt: new Date().toISOString(),
      states: states
    };

    this.config.pets[petId] = pet;
    this.saveConfig();
    console.log('Creating new pet:', pet.name, 'States:', Object.keys(states).join(', '));
    return petId;
  }

  // 删除宠物
  deletePet(petId) {
    if (petId === 'pet_default') {
      console.error('Cannot delete default pet');
      return false;
    }

    if (this.config.pets[petId]) {
      // 删除资源文件
      this.deletePetResources(petId);
      
      // 删除配置
      delete this.config.pets[petId];
      if (this.config.currentPetId === petId) {
        this.config.currentPetId = 'pet_default';
      }
      this.saveConfig();
      console.log('Deleting pet:', petId);
      return true;
    }
    return false;
  }

  // 切换宠物
  switchPet(petId) {
    if (this.config.pets[petId]) {
      this.config.currentPetId = petId;
      this.saveConfig();
      console.log('Switching to pet:', petId);
      return true;
    }
    return false;
  }

  // 重命名宠物
  renamePet(petId, newName) {
    if (this.config.pets[petId]) {
      this.config.pets[petId].name = newName;
      this.saveConfig();
      console.log('Renaming pet:', newName);
      return true;
    }
    return false;
  }

  // 为状态设置资源
  setStateResource(petId, stateName, resourcePath, isVideo = false, loop = false) {
    if (!this.config.pets[petId]) return false;

    const pet = this.config.pets[petId];
    if (!pet.states[stateName]) return false;

    // 复制资源文件到 pets 目录
    const localPath = this.copyResourceToPetsDir(resourcePath, petId, stateName, isVideo);
    
    if (!localPath) {
      console.error('Failed to copy resource');
      return false;
    }

    // 使用本地路径
    if (isVideo) {
      pet.states[stateName].video = localPath;
      pet.states[stateName].image = '';
      pet.states[stateName].loop = loop;  // 保存循环设置
    } else {
      pet.states[stateName].image = localPath;
      pet.states[stateName].video = '';
      pet.states[stateName].loop = loop;  // 图片也可以设置循环（虽然图片不需要）
    }

    this.saveConfig();
    console.log(`Setting ${pet.name} ${stateName} state resource: ${localPath} (loop: ${loop})`);
    return true;
  }

  // 设置状态文本
  setStateText(petId, stateName, text) {
    const pet = this.config.pets[petId];
    if (!pet || !pet.states[stateName]) return false;

    // 保存文本（多行用换行符分隔）
    pet.states[stateName].text = text;
    
    this.saveConfig();
    const lineCount = text.trim() ? text.split('\n').filter(l => l.trim()).length : 0;
    console.log(`Setting ${pet.name} ${stateName} state text: ${lineCount} line(s)`);
    return true;
  }

  // 标记状态为 AI 生成
  markStateAsAI(petId, stateName) {
    if (this.config.pets[petId] && this.config.pets[petId].states[stateName]) {
      this.config.pets[petId].states[stateName].aiGenerated = true;
      this.saveConfig();
      return true;
    }
    return false;
  }

  // 获取状态资源
  getStateResource(petId, stateName) {
    const pet = this.config.pets[petId];
    if (!pet || !pet.states[stateName]) return null;

    const state = pet.states[stateName];
    return {
      image: state.image,
      video: state.video,
      aiGenerated: state.aiGenerated,
      type: state.video ? 'video' : (state.image ? 'image' : 'none')
    };
  }

  // 获取当前宠物的状态资源
  getCurrentStateResource(stateName) {
    return this.getStateResource(this.config.currentPetId, stateName);
  }
}

module.exports = PetManager;
