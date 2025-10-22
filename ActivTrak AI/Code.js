// ActivTrak AI Productivity Analysis Script - Modified
// Configuration - only static values that rarely change
const CONFIG = {
  // BigQuery Project ID (keeping this as it's less likely to change)
  BIGQUERY_PROJECT_ID: 'us-activtrak-ac-prod',
  
  // Schedule Configuration
  SCHEDULE_ENABLED: true, // Set to false to disable automatic runs
  SCHEDULE_DAY: 'MONDAY', // Day to run the report
  SCHEDULE_HOUR: 9 // Hour to run (24-hour format)
};

// Get configuration from Script Properties
function getConfig(key) {
  const scriptProperties = PropertiesService.getScriptProperties();
  const value = scriptProperties.getProperty(key);
  
  if (!value && ['SLACK_WEBHOOK_URL', 'BIGQUERY_DATASET_ID', 'BIGQUERY_TABLE_ID', 'GEMINI_API_KEY'].includes(key)) {
    throw new Error(`${key} not configured. Please run setupConfiguration() or use the menu to set it.`);
  }
  
  return value;
}

// Function to set all configuration at once
function setupConfiguration() {
  const ui = SpreadsheetApp.getUi();
  
  ui.alert(
    'Setup Configuration',
    'You will be prompted to enter configuration values. Have the following ready:\n\n' +
    '1. Slack Webhook URL\n' +
    '2. BigQuery Dataset ID\n' +
    '3. BigQuery Table ID\n' +
    '4. Gemini API Key',
    ui.ButtonSet.OK
  );
  
  // Get each configuration value
  const configs = [
    {
      key: 'SLACK_WEBHOOK_URL',
      prompt: 'Enter your Slack Webhook URL:',
      example: 'https://hooks.slack.com/services/XXXXX/XXXXX/XXXXX'
    },
    {
      key: 'BIGQUERY_DATASET_ID',
      prompt: 'Enter your BigQuery Dataset ID:',
      example: '604700'
    },
    {
      key: 'BIGQUERY_TABLE_ID',
      prompt: 'Enter your BigQuery Table ID:',
      example: 'daily_user_summary'
    },
    {
      key: 'GEMINI_API_KEY',
      prompt: 'Enter your Gemini API Key:',
      example: 'Get from https://makersuite.google.com/app/apikey'
    }
  ];
  
  const scriptProperties = PropertiesService.getScriptProperties();
  const results = [];
  
  for (const config of configs) {
    const response = ui.prompt(
      config.key,
      `${config.prompt}\n\nExample: ${config.example}`,
      ui.ButtonSet.OK_CANCEL
    );
    
    if (response.getSelectedButton() === ui.Button.OK) {
      const value = response.getResponseText().trim();
      if (value) {
        scriptProperties.setProperty(config.key, value);
        results.push(`✅ ${config.key} set successfully`);
      } else {
        results.push(`⚠️ ${config.key} skipped (no value entered)`);
      }
    } else {
      results.push(`⚠️ ${config.key} skipped (cancelled)`);
    }
  }
  
  ui.alert(
    'Configuration Complete',
    results.join('\n'),
    ui.ButtonSet.OK
  );
}

// Individual setter functions for menu access
function setSlackWebhook() {
  showConfigDialog('SLACK_WEBHOOK_URL', 'Slack Webhook URL', 'https://hooks.slack.com/services/XXXXX/XXXXX/XXXXX');
}

function setBigQueryDataset() {
  showConfigDialog('BIGQUERY_DATASET_ID', 'BigQuery Dataset ID', '604700');
}

function setBigQueryTable() {
  showConfigDialog('BIGQUERY_TABLE_ID', 'BigQuery Table ID', 'daily_user_summary');
}

// Get Gemini API key from Script Properties
function getGeminiKey() {
  return getConfig('GEMINI_API_KEY');
}

// Function to set Gemini API key (keeping for compatibility)
function setGeminiKey() {
  showConfigDialog('GEMINI_API_KEY', 'Gemini API Key', 'Get from https://makersuite.google.com/app/apikey');
}

// Main function to run the entire process
function runProductivityAnalysis() {
  try {
    // Check configuration first
    const configCheck = checkConfiguration();
    if (!configCheck.configured) {
      throw new Error(`Missing configuration: ${configCheck.missing.join(', ')}. Please use Configuration menu to set these values.`);
    }
    
    console.log('Starting productivity analysis...');
    
    // Step 1: Query BigQuery
    const queryResults = queryBigQuery();
    if (!queryResults.success) {
      throw new Error('BigQuery query failed: ' + queryResults.error);
    }
    
    console.log(`Retrieved ${queryResults.data.length} rows from BigQuery`);
    
    // Step 2: Analyze with Gemini
    const analysis = analyzeWithGemini(queryResults.data);
    if (!analysis.success) {
      throw new Error('Gemini analysis failed: ' + analysis.error);
    }
    
    console.log('Gemini analysis completed');
    
    // Step 3: Send to Slack
    const slackResult = sendToSlack(analysis.summary, queryResults.data);
    if (!slackResult.success) {
      throw new Error('Slack notification failed: ' + slackResult.error);
    }
    
    console.log('Analysis complete and sent to Slack');
    
    return {
      success: true,
      message: 'Productivity analysis completed successfully',
      rowsProcessed: queryResults.data.length
    };
    
  } catch (error) {
    console.error('Error in productivity analysis:', error);
    
    // Send error notification to Slack if configured
    try {
      if (getConfig('SLACK_WEBHOOK_URL')) {
        sendErrorToSlack(error.toString());
      }
    } catch (e) {
      // Ignore error sending error notification
    }
    
    return {
      success: false,
      error: error.toString()
    };
  }
}

// Function to query BigQuery
function queryBigQuery() {
  try {
    // Get configuration from Script Properties
    const datasetId = getConfig('BIGQUERY_DATASET_ID');
    const tableId = getConfig('BIGQUERY_TABLE_ID');
    
    const query = `
      SELECT
        user_name,
        first_activity_datetime,
        last_activity_datetime,
        SUM(productive_active_duration_seconds + productive_passive_duration_seconds)/3600 AS productive_hrs_day
      FROM
        \`${CONFIG.BIGQUERY_PROJECT_ID}.${datasetId}.${tableId}\`
      WHERE
        DATE(first_activity_datetime) >= DATE_SUB(DATE_TRUNC(CURRENT_DATE(), WEEK(MONDAY)), INTERVAL 7 DAY)
        AND DATE(first_activity_datetime) < DATE_TRUNC(CURRENT_DATE(), WEEK(MONDAY))
      GROUP BY
        user_name,
        first_activity_datetime,
        last_activity_datetime
    `;
    
    const request = {
      query: query,
      useLegacySql: false
    };
    
    // Execute the query
    const queryResults = BigQuery.Jobs.query(request, CONFIG.BIGQUERY_PROJECT_ID);
    
    // Check if query completed
    if (!queryResults.jobComplete) {
      throw new Error('BigQuery job did not complete');
    }
    
    // Process results
    const rows = queryResults.rows || [];
    const schema = queryResults.schema.fields;
    
    // Convert rows to objects
    const data = rows.map(row => {
      const obj = {};
      schema.forEach((field, index) => {
        obj[field.name] = row.f[index].v;
      });
      return obj;
    });
    
    return {
      success: true,
      data: data,
      totalRows: queryResults.totalRows
    };
    
  } catch (error) {
    console.error('BigQuery error:', error);
    return {
      success: false,
      error: error.toString()
    };
  }
}

// Function to analyze data with Gemini
function analyzeWithGemini(data) {
  try {
    const apiKey = getGeminiKey();
    if (!apiKey) {
      return {
        success: false,
        error: 'Gemini API key not configured. Please run setGeminiKey() first.'
      };
    }
    
    // Prepare data summary for Gemini
    const dataForAnalysis = prepareDataForGemini(data);
    
    const url = `https://generativelanguage.googleapis.com/v1/models/gemini-1.5-flash:generateContent?key=${apiKey}`;
    
    const prompt = `You are a productivity analyst. Analyze the following employee productivity data from last week and provide insights.

Data Overview:
${dataForAnalysis.overview}

Top 10 Most Productive Users:
${dataForAnalysis.topUsers}

Bottom 10 Least Productive Users:
${dataForAnalysis.bottomUsers}

Daily Productivity Distribution:
${dataForAnalysis.dailyDistribution}

Please provide:
1. An executive summary short (2-3 sentences)
2. Key insights about productivity patterns
3. Notable findings about high and low performers
4. Recommendations for improving overall productivity
5. Any concerning patterns that management should address

IMPORTANT: Format your response for Slack using ONLY these formatting rules:
- Use single asterisks for bold text: *bold text*
- Use backticks for code/monospace: \`code\`
- Use simple numbered lists: 1. Item one
- Use simple bullet points with dashes: - Item one
- Keep paragraphs short and separated by double newlines
- Do NOT use headers with # symbols
- Do NOT use triple asterisks
- Do NOT use HTML tags
- Do NOT use tables or complex formatting`;
    
    const requestData = {
      "contents": [{
        "parts": [{
          "text": prompt
        }]
      }],
      "generationConfig": {
        "temperature": 0.3,
        "maxOutputTokens": 1500
      }
    };
    
    const response = UrlFetchApp.fetch(url, {
      method: 'post',
      headers: {
        "Content-Type": "application/json"
      },
      payload: JSON.stringify(requestData),
      muteHttpExceptions: true
    });
    
    const responseCode = response.getResponseCode();
    const responseText = response.getContentText();
    
    if (responseCode !== 200) {
      console.error('Gemini API Error:', responseText);
      return {
        success: false,
        error: `API Error (${responseCode}): ${responseText}`
      };
    }
    
    const result = JSON.parse(responseText);
    
    if (result.candidates && result.candidates[0] && result.candidates[0].content) {
      const summary = result.candidates[0].content.parts[0].text.trim();
      
      return {
        success: true,
        summary: summary,
        stats: dataForAnalysis
      };
    } else {
      throw new Error('Invalid response from Gemini API');
    }
    
  } catch (error) {
    console.error('Error analyzing with Gemini:', error);
    return {
      success: false,
      error: error.toString()
    };
  }
}

// Prepare data for Gemini analysis
function prepareDataForGemini(data) {
  // Calculate statistics
  const userProductivity = {};
  const dailyProductivity = {};
  let totalHours = 0;
  let totalRecords = 0;
  
  data.forEach(row => {
    const userName = row.user_name;
    const productiveHours = parseFloat(row.productive_hrs_day) || 0;
    const date = new Date(row.first_activity_datetime).toLocaleDateString();
    
    // Aggregate by user
    if (!userProductivity[userName]) {
      userProductivity[userName] = {
        totalHours: 0,
        days: 0
      };
    }
    userProductivity[userName].totalHours += productiveHours;
    userProductivity[userName].days += 1;
    
    // Aggregate by date
    if (!dailyProductivity[date]) {
      dailyProductivity[date] = {
        totalHours: 0,
        userCount: 0
      };
    }
    dailyProductivity[date].totalHours += productiveHours;
    dailyProductivity[date].userCount += 1;
    
    totalHours += productiveHours;
    totalRecords += 1;
  });
  
  // Calculate average productivity per user
  const userStats = Object.entries(userProductivity).map(([user, stats]) => ({
    user: user,
    avgDailyHours: stats.totalHours / stats.days,
    totalHours: stats.totalHours,
    daysWorked: stats.days
  }));
  
  // Sort users by average daily productivity
  userStats.sort((a, b) => b.avgDailyHours - a.avgDailyHours);
  
  // Get top and bottom performers
  const topUsers = userStats.slice(0, 10);
  const bottomUsers = userStats.slice(-10).reverse();
  
  // Format for Gemini
  const overview = `
Total Users: ${Object.keys(userProductivity).length}
Total Productive Hours: ${totalHours.toFixed(2)}
Average Hours per User per Day: ${(totalHours / totalRecords).toFixed(2)}
Date Range: Last week (7 days)
  `;
  
  const topUsersText = topUsers.map((u, i) => 
    `${i + 1}. ${u.user}: ${u.avgDailyHours.toFixed(2)} hrs/day (${u.daysWorked} days)`
  ).join('\n');
  
  const bottomUsersText = bottomUsers.map((u, i) => 
    `${i + 1}. ${u.user}: ${u.avgDailyHours.toFixed(2)} hrs/day (${u.daysWorked} days)`
  ).join('\n');
  
  const dailyDistributionText = Object.entries(dailyProductivity)
    .sort((a, b) => new Date(a[0]) - new Date(b[0]))
    .map(([date, stats]) => 
      `${date}: ${stats.totalHours.toFixed(2)} total hours, ${stats.userCount} users`
    ).join('\n');
  
  return {
    overview: overview,
    topUsers: topUsersText,
    bottomUsers: bottomUsersText,
    dailyDistribution: dailyDistributionText,
    rawStats: {
      userCount: Object.keys(userProductivity).length,
      totalHours: totalHours,
      avgHoursPerDay: totalHours / totalRecords
    }
  };
}

// Function to send results to Slack
function sendToSlack(summary, rawData) {
  try {
    const slackWebhookUrl = getConfig('SLACK_WEBHOOK_URL');
    
    // Sanitize the summary for Slack formatting
    const sanitizedSummary = sanitizeForSlack(summary);
    
    // Split summary into chunks if it's too long (Slack has a 3000 character limit per block)
    const summaryChunks = splitTextIntoChunks(sanitizedSummary, 2900);
    
    // Build blocks array
    const blocks = [
      {
        type: "header",
        text: {
          type: "plain_text",
          text: "📊 Weekly Productivity Analysis",
          emoji: true
        }
      },
      {
        type: "context",
        elements: [
          {
            type: "mrkdwn",
            text: `*Report Generated:* ${new Date().toLocaleString()} | *Data Period:* Previous Week`
          }
        ]
      },
      {
        type: "divider"
      }
    ];
    
    // Add summary chunks as separate blocks
    summaryChunks.forEach(chunk => {
      blocks.push({
        type: "section",
        text: {
          type: "mrkdwn",
          text: chunk
        }
      });
    });
    
    // Add footer
    blocks.push(
      {
        type: "divider"
      },
      {
        type: "context",
        elements: [
          {
            type: "mrkdwn",
            text: `_Analyzed ${rawData.length} productivity records from BigQuery_`
          }
        ]
      }
    );
    
    // Ensure we don't exceed Slack's 50 block limit
    if (blocks.length > 50) {
      blocks.splice(48, blocks.length - 50);
      blocks.push({
        type: "section",
        text: {
          type: "mrkdwn",
          text: "_... (content truncated due to length)_"
        }
      });
    }
    
    // Format the message for Slack
    const message = {
      text: "📊 Weekly Productivity Analysis Report",
      blocks: blocks
    };
    
    const response = UrlFetchApp.fetch(slackWebhookUrl, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(message),
      muteHttpExceptions: true
    });
    
    const responseCode = response.getResponseCode();
    const responseText = response.getContentText();
    
    if (responseCode === 200) {
      console.log('Successfully sent to Slack');
      return { success: true };
    } else {
      console.error('Slack API Error:', responseText);
      throw new Error(`Slack API returned ${responseCode}: ${responseText}`);
    }
    
  } catch (error) {
    console.error('Error sending to Slack:', error);
    return {
      success: false,
      error: error.toString()
    };
  }
}

// Function to sanitize text for Slack markdown
function sanitizeForSlack(text) {
  // Remove any HTML tags that Gemini might have included
  text = text.replace(/<[^>]*>/g, '');
  
  // Convert common markdown that might break Slack
  text = text.replace(/\*\*\*(.+?)\*\*\*/g, '*$1*'); // Convert triple asterisks to single
  text = text.replace(/\*\*(.+?)\*\*/g, '*$1*'); // Convert double asterisks to single
  text = text.replace(/###\s(.+)/g, '*$1*'); // Convert h3 to bold
  text = text.replace(/##\s(.+)/g, '*$1*'); // Convert h2 to bold
  text = text.replace(/#\s(.+)/g, '*$1*'); // Convert h1 to bold
  
  // Ensure numbered lists are properly formatted
  text = text.replace(/^(\d+)\.\s/gm, '$1. ');
  
  // Remove excessive newlines
  text = text.replace(/\n\n\n+/g, '\n\n');
  
  // Escape special Slack characters
  text = text.replace(/&/g, '&amp;');
  text = text.replace(/</g, '&lt;');
  text = text.replace(/>/g, '&gt;');
  
  // Ensure the text doesn't start or end with whitespace
  text = text.trim();
  
  return text;
}

// Function to split text into chunks
function splitTextIntoChunks(text, maxLength) {
  if (text.length <= maxLength) {
    return [text];
  }
  
  const chunks = [];
  const paragraphs = text.split('\n\n');
  let currentChunk = '';
  
  for (const paragraph of paragraphs) {
    if ((currentChunk + '\n\n' + paragraph).length > maxLength) {
      if (currentChunk) {
        chunks.push(currentChunk.trim());
        currentChunk = paragraph;
      } else {
        // Single paragraph is too long, split by sentences
        const sentences = paragraph.match(/[^.!?]+[.!?]+/g) || [paragraph];
        for (const sentence of sentences) {
          if ((currentChunk + ' ' + sentence).length > maxLength) {
            if (currentChunk) {
              chunks.push(currentChunk.trim());
              currentChunk = sentence;
            } else {
              // Single sentence is too long, force split
              chunks.push(sentence.substring(0, maxLength));
              currentChunk = sentence.substring(maxLength);
            }
          } else {
            currentChunk += (currentChunk ? ' ' : '') + sentence;
          }
        }
      }
    } else {
      currentChunk += (currentChunk ? '\n\n' : '') + paragraph;
    }
  }
  
  if (currentChunk) {
    chunks.push(currentChunk.trim());
  }
  
  return chunks;
}

// Function to send error notifications to Slack
function sendErrorToSlack(errorMessage) {
  try {
    const slackWebhookUrl = getConfig('SLACK_WEBHOOK_URL');
    
    const message = {
      text: "❌ Productivity Analysis Error",
      blocks: [
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: `❌ *Productivity Analysis Failed*\n\n*Error:* ${errorMessage}\n*Time:* ${new Date().toLocaleString()}`
          }
        }
      ]
    };
    
    UrlFetchApp.fetch(slackWebhookUrl, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(message)
    });
    
  } catch (error) {
    console.error('Failed to send error to Slack:', error);
  }
}

// Function to set up weekly trigger
function setupWeeklyTrigger() {
  // Remove existing triggers
  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(trigger => {
    if (trigger.getHandlerFunction() === 'runProductivityAnalysis') {
      ScriptApp.deleteTrigger(trigger);
    }
  });
  
  // Create new weekly trigger
  if (CONFIG.SCHEDULE_ENABLED) {
    ScriptApp.newTrigger('runProductivityAnalysis')
      .timeBased()
      .onWeekDay(ScriptApp.WeekDay[CONFIG.SCHEDULE_DAY])
      .atHour(CONFIG.SCHEDULE_HOUR)
      .create();
    
    console.log(`Weekly trigger set for ${CONFIG.SCHEDULE_DAY} at ${CONFIG.SCHEDULE_HOUR}:00`);
  }
}

// Test functions
function testBigQueryConnection() {
  const result = queryBigQuery();
  if (result.success) {
    console.log(`BigQuery test successful! Retrieved ${result.data.length} rows`);
    console.log('Sample data:', result.data.slice(0, 3));
  } else {
    console.error('BigQuery test failed:', result.error);
  }
}

function testGeminiAnalysis() {
  // Test with sample data
  const sampleData = [
    {
      user_name: 'John Doe',
      first_activity_datetime: '2024-01-15T08:00:00',
      last_activity_datetime: '2024-01-15T17:00:00',
      productive_hrs_day: '6.5'
    },
    {
      user_name: 'Jane Smith',
      first_activity_datetime: '2024-01-15T09:00:00',
      last_activity_datetime: '2024-01-15T18:00:00',
      productive_hrs_day: '7.2'
    }
  ];
  
  const result = analyzeWithGemini(sampleData);
  if (result.success) {
    console.log('Gemini analysis successful!');
    console.log('Summary:', result.summary);
  } else {
    console.error('Gemini analysis failed:', result.error);
  }
}

function testSlackIntegration() {
  const testMessage = `*🧪 Test Message from BigQuery Productivity Analysis*

This is a test of the Slack integration. If you're seeing this message, the integration is working correctly!

*Test Details:*
- Script: BigQuery to Gemini to Slack
- Timestamp: ${new Date().toLocaleString()}
- Status: ✅ Connection Successful

The script will analyze productivity data and send formatted reports like this one.`;
  
  const result = sendToSlack(testMessage, []);
  if (result.success) {
    console.log('Slack test successful!');
    SpreadsheetApp.getUi().alert('Success', 'Slack test message sent successfully! Check your Slack channel.', SpreadsheetApp.getUi().ButtonSet.OK);
  } else {
    console.error('Slack test failed:', result.error);
    SpreadsheetApp.getUi().alert('Error', `Slack test failed: ${result.error}`, SpreadsheetApp.getUi().ButtonSet.OK);
  }
}

// Menu functions for Google Sheets
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Productivity Analysis')
    .addItem('Run Analysis Now', 'runProductivityAnalysis')
    .addSeparator()
    .addItem('Test BigQuery Connection', 'testBigQueryConnection')
    .addItem('Test Gemini Analysis', 'testGeminiAnalysis')
    .addItem('Test Slack Integration', 'testSlackIntegration')
    .addSeparator()
    .addSubMenu(SpreadsheetApp.getUi().createMenu('Configuration')
      .addItem('Setup All Configuration', 'setupConfiguration')
      .addSeparator()
      .addItem('Set Slack Webhook URL', 'setSlackWebhook')
      .addItem('Set BigQuery Dataset ID', 'setBigQueryDataset')
      .addItem('Set BigQuery Table ID', 'setBigQueryTable')
      .addItem('Set Gemini API Key', 'setGeminiKey')
      .addSeparator()
      .addItem('View Current Configuration', 'viewConfiguration'))
    .addSeparator()
    .addItem('Setup Weekly Trigger', 'setupWeeklyTrigger')
    .addToUi();
}

// Function to view current configuration (masks sensitive values)
function viewConfiguration() {
  const scriptProperties = PropertiesService.getScriptProperties();
  const properties = scriptProperties.getProperties();
  
  const configItems = [
    { key: 'SLACK_WEBHOOK_URL', label: 'Slack Webhook URL' },
    { key: 'BIGQUERY_DATASET_ID', label: 'BigQuery Dataset ID' },
    { key: 'BIGQUERY_TABLE_ID', label: 'BigQuery Table ID' },
    { key: 'GEMINI_API_KEY', label: 'Gemini API Key' }
  ];
  
  let configDisplay = 'Current Configuration:\n\n';
  
  configItems.forEach(item => {
    const value = properties[item.key];
    if (value) {
      // Mask sensitive values
      let displayValue = value;
      if (item.key === 'SLACK_WEBHOOK_URL' || item.key === 'GEMINI_API_KEY') {
        displayValue = value.substring(0, 10) + '...' + value.substring(value.length - 4);
      }
      configDisplay += `✅ ${item.label}: ${displayValue}\n`;
    } else {
      configDisplay += `❌ ${item.label}: Not configured\n`;
    }
  });
  
  configDisplay += '\n\nStatic Configuration:\n';
  configDisplay += `Project ID: ${CONFIG.BIGQUERY_PROJECT_ID}\n`;
  configDisplay += `Schedule: ${CONFIG.SCHEDULE_DAY} at ${CONFIG.SCHEDULE_HOUR}:00`;
  
  SpreadsheetApp.getUi().alert('Configuration Status', configDisplay, SpreadsheetApp.getUi().ButtonSet.OK);
}

// Show dialog to set configuration values
function showConfigDialog(key, title, example) {
  const html = HtmlService.createHtmlOutput(`
    <div style="padding: 20px; font-family: Arial, sans-serif;">
      <h3>Set ${title}</h3>
      <p style="margin-bottom: 10px;">Enter your ${title} below:</p>
      ${example ? `<p style="font-size: 12px; color: #666; margin-bottom: 15px;">Example: ${example}</p>` : ''}
      <input type="${key.includes('KEY') || key.includes('WEBHOOK') ? 'password' : 'text'}" 
             id="configValue" 
             style="width: 100%; padding: 8px; margin: 10px 0; border: 1px solid #ddd; border-radius: 4px;" 
             placeholder="Enter ${title}...">
      <br>
      <button onclick="saveConfig()" 
              style="background: #2ED4B5; color: white; padding: 10px 20px; border: none; cursor: pointer; border-radius: 4px; margin-right: 10px;">
        Save
      </button>
      <button onclick="google.script.host.close()" 
              style="padding: 10px 20px; border: 1px solid #ddd; background: white; cursor: pointer; border-radius: 4px;">
        Cancel
      </button>
      <div id="message" style="margin-top: 15px; padding: 10px; display: none; border-radius: 4px;"></div>
    </div>
    <script>
      function saveConfig() {
        const value = document.getElementById('configValue').value;
        const messageDiv = document.getElementById('message');
        
        if (value) {
          google.script.run
            .withSuccessHandler(() => {
              messageDiv.style.display = 'block';
              messageDiv.style.backgroundColor = '#d4edda';
              messageDiv.style.color = '#155724';
              messageDiv.textContent = '✅ Configuration saved successfully!';
              setTimeout(() => google.script.host.close(), 1500);
            })
            .withFailureHandler((error) => {
              messageDiv.style.display = 'block';
              messageDiv.style.backgroundColor = '#f8d7da';
              messageDiv.style.color = '#721c24';
              messageDiv.textContent = '❌ Error: ' + error;
            })
            .saveConfigValue('${key}', value);
        } else {
          messageDiv.style.display = 'block';
          messageDiv.style.backgroundColor = '#fff3cd';
          messageDiv.style.color = '#856404';
          messageDiv.textContent = '⚠️ Please enter a value';
        }
      }
      
      // Allow Enter key to save
      document.getElementById('configValue').addEventListener('keypress', function(e) {
        if (e.key === 'Enter') {
          saveConfig();
        }
      });
    </script>
  `)
  .setWidth(450)
  .setHeight(300);
  
  SpreadsheetApp.getUi().showModalDialog(html, `Set ${title}`);
}

// Save configuration value from dialog
function saveConfigValue(key, value) {
  const scriptProperties = PropertiesService.getScriptProperties();
  scriptProperties.setProperty(key, value);
  return true;
}

// Show dialog to set Gemini API key (keeping for backward compatibility)
function showAPIKeyDialog() {
  showConfigDialog('GEMINI_API_KEY', 'Gemini API Key', 'Get from https://makersuite.google.com/app/apikey');
}

// Save API key from dialog
function saveAPIKey(key) {
  const scriptProperties = PropertiesService.getScriptProperties();
  scriptProperties.setProperty('GEMINI_API_KEY', key);
  return true;
}

// Check if all required configuration is set
function checkConfiguration() {
  const required = ['SLACK_WEBHOOK_URL', 'BIGQUERY_DATASET_ID', 'BIGQUERY_TABLE_ID', 'GEMINI_API_KEY'];
  const scriptProperties = PropertiesService.getScriptProperties();
  const properties = scriptProperties.getProperties();
  
  const missing = required.filter(key => !properties[key]);
  
  if (missing.length > 0) {
    return {
      configured: false,
      missing: missing
    };
  }
  
  return {
    configured: true,
    missing: []
  };
}

// Manual run function with UI feedback
function runAnalysisWithUI() {
  const ui = SpreadsheetApp.getUi();
  ui.alert('Starting Analysis', 'Running productivity analysis... This may take a few moments.', ui.ButtonSet.OK);
  
  const result = runProductivityAnalysis();
  
  if (result.success) {
    ui.alert('Success!', `Analysis completed successfully!\n\nRows processed: ${result.rowsProcessed}\n\nCheck your Slack channel for the detailed report.`, ui.ButtonSet.OK);
  } else {
    ui.alert('Error', `Analysis failed:\n\n${result.error}`, ui.ButtonSet.OK);
  }
}