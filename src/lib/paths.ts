// Re-export shared path utilities for the renderer (no duplicate logic).
export {
  normalizeRelativePath,
  parseNoteTarget,
  basenameWithoutExt,
  dirnameRelative,
  noteTitleFromName,
  buildNewNotePath,
} from '../../shared/paths';