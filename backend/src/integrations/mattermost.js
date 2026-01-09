const getTeamId = async (baseUrl, token, teamName) => {
    const res = await fetch(`${baseUrl}/api/v4/teams/name/${teamName}`, {
        headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) throw new Error(`Failed to get team '${teamName}': ${res.status} ${res.statusText}`);
    const data = await res.json();
    return data.id;
};

const getChannelId = async (baseUrl, token, teamId, channelName) => {
    const res = await fetch(`${baseUrl}/api/v4/teams/${teamId}/channels/name/${channelName}`, {
        headers: { 'Authorization': `Bearer ${token}` }
    });
    if (!res.ok) throw new Error(`Failed to get channel '${channelName}': ${res.status} ${res.statusText}`);
    const data = await res.json();
    return data.id;
};

const postMessage = async (baseUrl, token, channelId, message) => {
    const res = await fetch(`${baseUrl}/api/v4/posts`, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            channel_id: channelId,
            message: message
        })
    });

    if (!res.ok) throw new Error(`Failed to post message: ${res.status} ${res.statusText}`);
    const data = await res.json();
    return data;
};

module.exports = {
    getTeamId,
    getChannelId,
    postMessage
};
