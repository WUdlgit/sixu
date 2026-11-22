import { Store } from '@tauri-apps/plugin-store'
import { create } from 'zustand'
import { stripLegacyGuidanceFromDefaultPrompt } from '@/lib/sixu/writing'

export interface Prompt {
  id: string
  title: string
  content: string
  isDefault?: boolean
}

interface PromptState {
  promptList: Prompt[]
  currentPrompt: Prompt | null
  
  initPromptData: () => Promise<void>
  setPromptList: (promptList: Prompt[]) => Promise<void>
  addPrompt: (prompt: Omit<Prompt, 'id'>) => Promise<void>
  updatePrompt: (prompt: Prompt) => Promise<void>
  deletePrompt: (id: string) => Promise<void>
  setCurrentPrompt: (prompt: Prompt | null) => Promise<void>
}

const usePromptStore = create<PromptState>((set, get) => ({
  // The writing boundaries are injected on every request by lib/sixu/profile,
  // so the default prompt stays empty instead of repeating them.
  promptList: [
    {
      id: '0',
      title: '思序写作伙伴',
      content: '',
      isDefault: true
    }
  ],
  currentPrompt: null,
  
  initPromptData: async () => {
    const store = await Store.load('store.json');
    const stored = await store.get<unknown>('promptList');
    const storedPromptList = Array.isArray(stored) ? stored as Prompt[] : null;
    const promptList = storedPromptList
      ? stripLegacyGuidanceFromDefaultPrompt(storedPromptList)
      : get().promptList;
    if (stored == null || (storedPromptList && promptList !== storedPromptList)) {
      await store.set('promptList', promptList);
    }
    set({ promptList });
    const currentPromptId = await store.get<string>('currentPromptId');
    if (currentPromptId) {
      const prompt = get().promptList.find(item => item.id === currentPromptId);
      if (prompt) {
        set({ currentPrompt: prompt });
      }
    } else {
      // 默认使用第一个prompt
      const defaultPrompt = get().promptList[0];
      set({ currentPrompt: defaultPrompt });
      await store.set('currentPromptId', defaultPrompt.id);
    }
  },
  
  setPromptList: async (promptList) => {
    set({ promptList });
    const store = await Store.load('store.json');
    await store.set('promptList', promptList);
  },
  
  addPrompt: async (promptData) => {
    const prompt: Prompt = {
      id: Date.now().toString(),
      ...promptData
    };
    
    const promptList = [...get().promptList, prompt];
    await get().setPromptList(promptList);
  },
  
  updatePrompt: async (updatedPrompt) => {
    const promptList = get().promptList.map(prompt => 
      prompt.id === updatedPrompt.id ? updatedPrompt : prompt
    );
    
    await get().setPromptList(promptList);
    
    // 如果更新的是当前选中的prompt，同时更新currentPrompt
    const currentPrompt = get().currentPrompt;
    if (currentPrompt && currentPrompt.id === updatedPrompt.id) {
      set({ currentPrompt: updatedPrompt });
    }
  },
  
  deletePrompt: async (id) => {
    // 不允许删除默认prompt
    const promptToDelete = get().promptList.find(prompt => prompt.id === id);
    if (promptToDelete?.isDefault) return;
    
    const promptList = get().promptList.filter(prompt => prompt.id !== id);
    await get().setPromptList(promptList);
    
    // 如果删除的是当前选中的prompt，将当前prompt设置为默认prompt
    const currentPrompt = get().currentPrompt;
    if (currentPrompt && currentPrompt.id === id) {
      const defaultPrompt = get().promptList.find(prompt => prompt.isDefault);
      if (defaultPrompt) {
        await get().setCurrentPrompt(defaultPrompt);
      }
    }
  },
  
  setCurrentPrompt: async (prompt) => {
    set({ currentPrompt: prompt });
    if (prompt) {
      const store = await Store.load('store.json');
      await store.set('currentPromptId', prompt.id);
    }
  }
}));

export default usePromptStore;
