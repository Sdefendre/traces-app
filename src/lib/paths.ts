// Re-export shared path utilities for the renderer (no duplicate logic).
export {
  normalizeRelativePath,
  noteNameKey,
  parseNoteTarget,
  basenameWithoutExt,
  dirnameRelative,
  noteTitleFromName,
  sanitizeNoteName,
  stripLinkFragment,
  buildNewNotePath,
} from '../../shared/paths';