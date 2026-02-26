// Dashboard JavaScript
// Most functionality is inline in the HTML template
// This file contains any additional utilities

function apiCall(endpoint, data) {
    return fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
    }).then(r => r.json());
}

function uploadFile() {
    const input = document.getElementById('file-upload');
    const file = input.files[0];
    if (!file) return;
    
    const formData = new FormData();
    formData.append('file', file);
    formData.append('path', currentPath);
    
    fetch('/api/upload', { method: 'POST', body: formData })
        .then(r => r.json())
        .then(d => {
            if (d.success) {
                refreshFiles();
            } else {
                alert('Upload failed: ' + d.error);
            }
        });
    input.value = '';
}

// Make functions globally available
window.loadStats = loadStats;
window.refreshFiles = refreshFiles;
window.goDir = goDir;
window.goUp = goUp;
window.runCmd = runCmd;
window.quickAction = quickAction;
window.uploadFile = uploadFile;
