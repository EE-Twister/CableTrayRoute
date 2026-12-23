import '../cdnFallback.js';
import './components/navigation.js';
import '../site.js';
import './library/libraryPage.js';

window.addEventListener('load', () => {
  window.initCdnFallback([{ global: 'XLSX', label: 'Library spreadsheet import/export (XLSX)' }]);
});

export { getItem, setItem } from './libraryStorage.mjs';
export { default as openModal, showAlertModal } from './components/modal.js';
export { getAuthContextState } from '../projectStorage.js';
export { validateLibraryPayload } from './validation/librarySchema.mjs';
export {
  assessProtectiveDeviceLibraryEntry,
  summarizeProtectiveDeviceLibrary,
} from '../analysis/protectiveDeviceLibrary.mjs';
export { createProtectiveDeviceCatalogLoader } from './protectiveDevices/catalogLoader.mjs';
