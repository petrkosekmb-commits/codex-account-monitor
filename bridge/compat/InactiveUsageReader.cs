using System;
using System.Text.Json;
using System.Threading.Tasks;
namespace CodexAccountDesk;
internal static class InactiveUsageReader
{
    internal static async Task<JsonElement> ReadAsync(Func<string,object,Task<JsonElement>> request,Func<bool> ownsRefresh,string expectedEmail)
    {
        try{return await request("account/rateLimits/read",new{}).ConfigureAwait(false);}
        catch(CodexRequestException error) when(error.Operation=="account/rateLimits/read"&&error.Message.Contains("401",StringComparison.Ordinal))
        { return await RenewAsync(request,ownsRefresh,expectedEmail).ConfigureAwait(false); }
    }
    internal static async Task<JsonElement> RenewAsync(Func<string,object,Task<JsonElement>> request,Func<bool> ownsRefresh,string expectedEmail,Func<string?>? refreshFailure=null)
    {
        if(!ownsRefresh())throw new SessionCredentialException(SessionCredentialPolicy.RefreshPending);
        try
        {
            var result=await request("account/read",new{refreshToken=true}).ConfigureAwait(false);
            if(!result.TryGetProperty("account",out var account)||account.ValueKind!=JsonValueKind.Object)
            {
                // account=null and usage token_revoked alone cannot establish
                // rejection of the refresh grant. Consult fixed stderr evidence.
                JsonElement? probe=null;
                if(!ownsRefresh())throw new SessionCredentialException(SessionCredentialPolicy.RefreshPending);
                try { probe=await request("account/rateLimits/read",new{}).ConfigureAwait(false); }
                catch(CodexRequestException error)
                {
                    var explicitCode=RefreshFailureEvidence.Code(error.Message);
                    if(explicitCode!=null)throw new SessionCredentialException(SessionCredentialPolicy.Reauthenticate,explicitCode);
                }
                for(var i=0;refreshFailure!=null&&refreshFailure()==null&&i<4;i++)await Task.Delay(25).ConfigureAwait(false);
                var code=refreshFailure?.Invoke();
                if(code!=null&&RefreshFailureEvidence.Code(code)!=null)throw new SessionCredentialException(SessionCredentialPolicy.Reauthenticate,code);
                // A successful limits call can precede account discovery. Re-read
                // identity without rotating a second time before accepting it.
                if(probe is JsonElement limits && limits.ValueKind==JsonValueKind.Object &&
                   (limits.TryGetProperty("rateLimits",out _)||limits.TryGetProperty("rateLimitsByLimitId",out _)))
                {
                    if(!ownsRefresh())throw new SessionCredentialException(SessionCredentialPolicy.RefreshPending);
                    var check=await request("account/read",new{refreshToken=false}).ConfigureAwait(false);
                    if(check.TryGetProperty("account",out var verified)&&verified.ValueKind==JsonValueKind.Object)
                    {
                        if(JsonValue.String(verified,"type")!="chatgpt"||!string.Equals(JsonValue.String(verified,"email"),expectedEmail,StringComparison.OrdinalIgnoreCase))
                            throw new SessionCredentialException("usage_identity_mismatch");
                        if(!ownsRefresh())throw new SessionCredentialException(SessionCredentialPolicy.RefreshPending);
                        return limits;
                    }
                }
                throw new SessionCredentialException(SessionCredentialPolicy.Retry){Data={["missingAccount"]=true}};
            }
            if(JsonValue.String(account,"type")!="chatgpt"||!string.Equals(JsonValue.String(account,"email"),expectedEmail,StringComparison.OrdinalIgnoreCase))
                throw new SessionCredentialException("usage_identity_mismatch");
            if(!ownsRefresh())throw new SessionCredentialException(SessionCredentialPolicy.RefreshPending);
            return await request("account/rateLimits/read",new{}).ConfigureAwait(false);
        }
        catch(TimeoutException)
        {
            // Only a definitive rejection from this isolated refresh process warrants sign-in.
            if(refreshFailure?.Invoke() is string evidence && RefreshFailureEvidence.Code(evidence) is string code)
                throw new SessionCredentialException(SessionCredentialPolicy.Reauthenticate,code);
            throw;
        }
        catch(CodexRequestException error) when(RefreshFailureEvidence.Code(error.Message)!=null)
        { throw new SessionCredentialException(SessionCredentialPolicy.Reauthenticate,RefreshFailureEvidence.Code(error.Message)); }
    }
}
