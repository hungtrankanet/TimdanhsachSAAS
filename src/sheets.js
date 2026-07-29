import { get } from './database.js';
import { GoogleSpreadsheet } from 'google-spreadsheet';
import { JWT } from 'google-auth-library';
import fs from 'fs';
import path from 'path';

// Global variable for the JWT auth
let serviceAccountAuth = null;

async function getAuth() {
  if (serviceAccountAuth) return serviceAccountAuth;
  
  const keyPath = path.resolve('google-service-account.json');
  if (!fs.existsSync(keyPath)) {
    throw new Error('Service account key not found at: google-service-account.json');
  }
  
  const keyFile = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
  
  serviceAccountAuth = new JWT({
    email: keyFile.client_email,
    key: keyFile.private_key,
    scopes: [
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/drive'
    ],
  });
  
  return serviceAccountAuth;
}

export async function syncLeadToSheet(lead) {
  try {
    const workspaceId = lead.workspace_id || 1;
    const configRow = await get('SELECT value FROM configs WHERE workspace_id = ? AND key = "sheets_id"', [workspaceId]);
    if (!configRow || !configRow.value) {
      console.warn(`[Workspace ${workspaceId}] Google Sheets ID not configured. Skipping sync.`);
      return false;
    }

    const sheetId = configRow.value;
    console.log(`[Workspace ${workspaceId}] Syncing lead [${lead.brand_name}] to Google Sheet ID: ${sheetId}...`);

    const auth = await getAuth();
    const doc = new GoogleSpreadsheet(sheetId, auth);
    
    await doc.loadInfo(); 
    
    const campaignTabName = lead.campaign_name || 'Mặc định';
    let sheet = doc.sheetsByTitle[campaignTabName];
    
    // If sheet doesn't exist, create it
    if (!sheet) {
      sheet = await doc.addSheet({ title: campaignTabName });
    } 
    
    try {
      await sheet.loadHeaderRow();
    } catch (e) {
      await sheet.setHeaderRow([
        'ID', 'Brand Name', 'Phone', 'Address', 'City', 'Map URL',
        'Website', 'Facebook', 'AI Evaluation', 'Status'
      ]);
    }
    
    await sheet.addRow({
      'ID': lead.id,
      'Brand Name': lead.brand_name || '',
      'Phone': lead.phone || '',
      'Address': lead.address || '',
      'City': lead.city || '',
      'Map URL': lead.map_url || '',
      'Website': lead.website || '',
      'Facebook': lead.facebook_url || '',
      'AI Evaluation': lead.ai_evaluation || '',
      'Status': lead.verification_status || ''
    });

    console.log(`[Workspace ${workspaceId}] Successfully synced lead [${lead.brand_name}] to Google Sheets.`);
    return true;
  } catch (error) {
    console.error('Error syncing lead to Google Sheets:', error);
    return false;
  }
}

export async function autoCreateSheet(workspaceName) {
  try {
    const auth = await getAuth();
    
    // Create new spreadsheet
    const doc = await GoogleSpreadsheet.createNewSpreadsheetDocument(auth, { title: workspaceName || 'Dự án mới' });
    const sheetId = doc.spreadsheetId;
    
    // Call Google Drive API to share it with "Anyone with link can edit"
    const { google } = await import('googleapis');
    const drive = google.drive({ version: 'v3', auth: auth });
    
    await drive.permissions.create({
      fileId: sheetId,
      requestBody: {
        role: 'writer',
        type: 'anyone'
      }
    });
    
    return {
      success: true,
      sheetId: sheetId,
      url: `https://docs.google.com/spreadsheets/d/${sheetId}/edit`
    };
  } catch (error) {
    console.error('Error auto-creating Google Sheet:', error);
    return {
      success: false,
      error: error.message
    };
  }
}
