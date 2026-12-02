using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using ReelRoulette.Server.Contracts;

namespace ReelRoulette.Server.Services;

/// <summary>Reads the entry a client sends to <c>POST /api/logs/client</c>, which takes only valid ones.</summary>
internal static class ClientLogEntryReader
{
    internal const string Required = "required";
    internal const string InvalidType = "invalid_type";
    internal const string InvalidValue = "invalid_value";
    internal const string UnknownField = "unknown_field";
    internal const string TooLarge = "too_large";
    internal const string Conflict = "conflict";

    /// <summary>The most bytes of JSON <c>data</c> and <c>ex</c> take together, since <c>ex</c> goes into <c>data</c>.</summary>
    internal const int MaxDataBytes = 4 * 1024;

    /// <summary>The most characters one text value in <c>data</c> or <c>ex</c> has.</summary>
    internal const int MaxDataTextLength = 256;

    private const int MaxUserAgentLength = 256;

    /// <summary>The fields a client must send.</summary>
    internal static readonly string[] RequiredFields = ["lvl", "svc", "comp", "op", "msg"];

    /// <summary>The text fields a client can leave out.</summary>
    internal static readonly string[] OptionalTextFields =
        ["cat", "evt", "clientOpId", "traceId", "spanId", "clientId", "sessionId", "ver", "build", "clientTs"];

    /// <summary>The fields of <c>ex</c> and <c>data.error</c>, and the ones they must have.</summary>
    internal static readonly string[] ErrorFields = ["type", "code", "messageSafe", "fingerprint"];

    internal static readonly string[] RequiredErrorFields = ["type"];

    /// <summary>The one <c>svc</c> a client sends, so a client's entry can't pass as the server's.</summary>
    internal static readonly string[] ClientOrigins = [ServerLogOrigin.Webui.ToString().ToLowerInvariant()];

    private static readonly string[] Levels = ServerLogEntry.ValuesOf<ServerLogLevel>();
    private static readonly string[] Categories = ServerLogEntry.ValuesOf<ServerLogCategory>();

    /// <summary>
    /// The entry as sent, with <c>ex</c> moved to <c>data.error</c> and the caller's address and browser added, or null
    /// with every error found. Its size is checked last, once its fields are valid.
    /// </summary>
    internal static (ServerLogEntry? Entry, List<ClientLogError> Errors) Read(JsonElement body, string? srcIp, string? userAgent)
    {
        if (body.ValueKind != JsonValueKind.Object)
        {
            return (null, [new(InvalidType, "", "The entry must be a JSON object.")]);
        }

        var errors = RequiredFields
            .Where(field => !body.TryGetProperty(field, out _))
            .Select(field => new ClientLogError(Required, field, "This field is required."))
            .ToList();
        foreach (var property in body.EnumerateObject())
        {
            CheckField(property.Name, property.Value, errors);
        }

        var hasError = body.TryGetProperty("ex", out var ex);
        var hasData = body.TryGetProperty("data", out var data);
        if (hasError && hasData && data.ValueKind == JsonValueKind.Object && data.TryGetProperty("error", out _))
        {
            errors.Add(new(Conflict, "ex", "Send ex or data.error, not both."));
        }

        if ((hasData ? Size(data) : 0) + (hasError ? Size(ex) : 0) > MaxDataBytes)
        {
            errors.Add(new(TooLarge, "data", $"data and ex can take up to {MaxDataBytes} bytes together."));
        }

        if (errors.Count > 0)
        {
            return (null, errors);
        }

        var entry = body.Deserialize<ServerLogEntry>(ServerLogService.EntryJson)! with
        {
            SrcIp = srcIp,
            UserAgent = string.IsNullOrEmpty(userAgent) ? null : userAgent[..Math.Min(userAgent.Length, MaxUserAgentLength)]
        };
        if (hasError)
        {
            var withError = entry.Data ?? [];
            withError["error"] = JsonObject.Create(ex);
            entry = entry with { Data = withError };
        }

        return ServerLogService.Fits(entry)
            ? (entry, errors)
            : (null, [new(TooLarge, "", $"The entry's line can take up to {ServerLogService.MaxEntryBytes} bytes.")]);
    }

    private static void CheckField(string field, JsonElement value, List<ClientLogError> errors)
    {
        switch (field)
        {
            case "lvl":
                CheckOneOf(Levels, value, field, errors);
                break;
            case "cat":
                CheckOneOf(Categories, value, field, errors);
                break;
            case "svc":
                CheckOneOf(ClientOrigins, value, field, errors);
                break;
            case "data":
                CheckData(value, errors);
                break;
            case "ex":
                CheckError(value, field, errors);
                break;
            default:
                var required = RequiredFields.Contains(field);
                if (!required && !OptionalTextFields.Contains(field))
                {
                    errors.Add(new(UnknownField, field, "Clients can't send this field."));
                }
                else if (value.ValueKind != JsonValueKind.String)
                {
                    errors.Add(new(InvalidType, field, "This field must be text."));
                }
                else if (required && string.IsNullOrWhiteSpace(value.GetString()))
                {
                    errors.Add(new(Required, field, "This field can't be blank."));
                }

                break;
        }
    }

    private static void CheckOneOf(string[] values, JsonElement value, string field, List<ClientLogError> errors)
    {
        if (value.ValueKind != JsonValueKind.String || !values.Contains(value.GetString()))
        {
            errors.Add(new(InvalidValue, field, $"This field must be one of {string.Join(", ", values)}."));
        }
    }

    // Single values, and objects that hold only single values.
    private static void CheckData(JsonElement data, List<ClientLogError> errors)
    {
        if (data.ValueKind != JsonValueKind.Object)
        {
            errors.Add(new(InvalidType, "data", "This field must be a JSON object."));
            return;
        }

        foreach (var property in data.EnumerateObject())
        {
            var field = $"data.{property.Name}";
            if (property.Name == "error")
            {
                CheckError(property.Value, field, errors);
            }
            else if (property.Value.ValueKind == JsonValueKind.Object)
            {
                foreach (var nested in property.Value.EnumerateObject())
                {
                    CheckValue(nested.Value, $"{field}.{nested.Name}", errors);
                }
            }
            else
            {
                CheckValue(property.Value, field, errors);
            }
        }
    }

    private static void CheckError(JsonElement error, string field, List<ClientLogError> errors)
    {
        if (error.ValueKind != JsonValueKind.Object)
        {
            errors.Add(new(InvalidType, field, "This field must be a JSON object."));
            return;
        }

        foreach (var required in RequiredErrorFields.Where(required => !error.TryGetProperty(required, out _)))
        {
            errors.Add(new(Required, $"{field}.{required}", "This field is required."));
        }

        foreach (var property in error.EnumerateObject())
        {
            var name = $"{field}.{property.Name}";
            if (!ErrorFields.Contains(property.Name))
            {
                errors.Add(new(UnknownField, name, "Clients can't send this field."));
            }
            else if (property.Value.ValueKind != JsonValueKind.String)
            {
                errors.Add(new(InvalidType, name, "This field must be text."));
            }
            else
            {
                CheckValue(property.Value, name, errors);
            }
        }
    }

    private static void CheckValue(JsonElement value, string field, List<ClientLogError> errors)
    {
        if (value.ValueKind is JsonValueKind.Object or JsonValueKind.Array)
        {
            errors.Add(new(InvalidType, field, "This field can't be a list, or an object inside another."));
        }
        else if (value.ValueKind == JsonValueKind.String && value.GetString()!.Length > MaxDataTextLength)
        {
            errors.Add(new(TooLarge, field, $"This field can have up to {MaxDataTextLength} characters."));
        }
    }

    private static int Size(JsonElement value) => Encoding.UTF8.GetByteCount(value.GetRawText());
}
