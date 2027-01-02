/**
 * Drops live corpus references when an encrypted workspace is locked.
 * JavaScript cannot guarantee zeroization; this clears reachable app state and
 * derived indexes so the browser can reclaim the data.
 */
import { useStudioStore } from './store'
import { resetSearchCache } from './slices/chat-slice'

/** Clears user corpus, drafts, chat, and corpus-derived history from the store. */
export const clearWorkspaceFromMemory = (): void => {
  useStudioStore.getState().clearChat()
  resetSearchCache()
  useStudioStore.setState({
    entities: [],
    claims: [],
    proposals: [],
    chat: [],
    entityHistory: [],
    historyIndex: -1,
    graph: undefined,
    mindMap: undefined,
    links: undefined,
    tags: undefined,
    graphViews: [],
    searchQuery: '',
    tagQuery: '',
    propertyPredicates: [],
    selectedEntityId: null,
    editingEntityId: null,
    pendingEntityName: null,
    commandOpen: false,
    shortcutsOpen: false,
    mobileDrawerOpen: false,
  })
}
