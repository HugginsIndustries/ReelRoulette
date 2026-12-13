using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// Reads route and schema property names from shared/api/openapi.yaml by indentation, and checks
/// server responses against them with the serializer options ASP.NET uses for minimal API results.
/// </summary>
internal static class OpenApiSpec
{
    private static readonly Regex PathLine = new(@"^  (/\S*):\s*$", RegexOptions.Compiled);
    private static readonly Regex MethodLine = new(@"^    (get|post|put|patch|delete):\s*$", RegexOptions.Compiled);
    private static readonly Regex SchemaNameLine = new(@"^    ([A-Za-z0-9_]+):\s*$", RegexOptions.Compiled);
    private static readonly Regex SchemaPropertyLine = new(@"^        ([A-Za-z0-9_]+):\s*$", RegexOptions.Compiled);
    private static readonly Regex ResponseCodeLine = new(@"^        ""(\d{3})"":\s*$", RegexOptions.Compiled);
    private static readonly Regex SchemaReference = new(@"\$ref: ""#/components/schemas/([A-Za-z0-9_]+)""", RegexOptions.Compiled);

    public static JsonSerializerOptions ServerJsonOptions { get; } =
        new Microsoft.AspNetCore.Http.Json.JsonOptions().SerializerOptions;

    public static string RepoPath(params string[] relativeSegments)
    {
        var root = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".."));
        return Path.Combine([root, .. relativeSegments]);
    }

    public static string[] ReadLines()
    {
        return File.ReadAllLines(RepoPath("shared", "api", "openapi.yaml"));
    }

    /// <summary>Returns "METHOD /path" for every operation under <c>paths:</c>.</summary>
    public static SortedSet<string> ReadOperations()
    {
        var operations = new SortedSet<string>(StringComparer.Ordinal);
        string? currentPath = null;
        var inPaths = false;
        foreach (var line in ReadLines())
        {
            if (line == "paths:")
            {
                inPaths = true;
                continue;
            }

            if (inPaths && line.Length > 0 && !char.IsWhiteSpace(line[0]))
            {
                break;
            }

            if (!inPaths)
            {
                continue;
            }

            var pathMatch = PathLine.Match(line);
            if (pathMatch.Success)
            {
                currentPath = pathMatch.Groups[1].Value;
                continue;
            }

            var methodMatch = MethodLine.Match(line);
            if (methodMatch.Success && currentPath != null)
            {
                operations.Add($"{methodMatch.Groups[1].Value.ToUpperInvariant()} {currentPath}");
            }
        }

        return operations;
    }

    /// <summary>
    /// Returns the lines of one operation under <c>paths:</c>, such as <c>POST /api/playback/sessions</c>, from its method
    /// line to the next method or path. Empty when the spec has no such operation.
    /// </summary>
    public static string ReadOperationText(string operation)
    {
        var text = new List<string>();
        string? currentPath = null;
        var inPaths = false;
        var inOperation = false;
        foreach (var line in ReadLines())
        {
            if (line == "paths:")
            {
                inPaths = true;
                continue;
            }

            if (inPaths && line.Length > 0 && !char.IsWhiteSpace(line[0]))
            {
                break;
            }

            if (!inPaths)
            {
                continue;
            }

            var pathMatch = PathLine.Match(line);
            if (pathMatch.Success)
            {
                currentPath = pathMatch.Groups[1].Value;
                inOperation = false;
                continue;
            }

            var methodMatch = MethodLine.Match(line);
            if (methodMatch.Success)
            {
                inOperation = currentPath != null &&
                    string.Equals($"{methodMatch.Groups[1].Value.ToUpperInvariant()} {currentPath}", operation, StringComparison.Ordinal);
                continue;
            }

            if (inOperation)
            {
                text.Add(line);
            }
        }

        return string.Join('\n', text);
    }

    /// <summary>Returns the operations under <c>paths:</c> that list <paramref name="statusCode"/> as a response.</summary>
    public static SortedSet<string> ReadOperationsWithResponse(string statusCode)
    {
        var operations = new SortedSet<string>(StringComparer.Ordinal);
        string? currentPath = null;
        string? currentOperation = null;
        var inPaths = false;
        foreach (var line in ReadLines())
        {
            if (line == "paths:")
            {
                inPaths = true;
                continue;
            }

            if (inPaths && line.Length > 0 && !char.IsWhiteSpace(line[0]))
            {
                break;
            }

            if (!inPaths)
            {
                continue;
            }

            var pathMatch = PathLine.Match(line);
            if (pathMatch.Success)
            {
                currentPath = pathMatch.Groups[1].Value;
                currentOperation = null;
                continue;
            }

            var methodMatch = MethodLine.Match(line);
            if (methodMatch.Success && currentPath != null)
            {
                currentOperation = $"{methodMatch.Groups[1].Value.ToUpperInvariant()} {currentPath}";
                continue;
            }

            var codeMatch = ResponseCodeLine.Match(line);
            if (codeMatch.Success && currentOperation != null && codeMatch.Groups[1].Value == statusCode)
            {
                operations.Add(currentOperation);
            }
        }

        return operations;
    }

    /// <summary>Returns the property names listed under <c>components.schemas.{name}.properties</c>.</summary>
    public static SortedSet<string> ReadSchemaProperties(string schemaName)
    {
        var properties = new SortedSet<string>(StringComparer.Ordinal);
        var inProperties = false;
        foreach (var line in ReadSchemaLines(schemaName))
        {
            if (Indent(line) == 6)
            {
                inProperties = line == "      properties:";
                continue;
            }

            if (inProperties)
            {
                var propertyMatch = SchemaPropertyLine.Match(line);
                if (propertyMatch.Success)
                {
                    properties.Add(propertyMatch.Groups[1].Value);
                }
            }
        }

        return properties;
    }

    /// <summary>
    /// Returns the property names listed under <c>components.schemas.{name}.required</c>, written inline or as a list.
    /// </summary>
    public static SortedSet<string> ReadSchemaRequired(string schemaName)
    {
        var required = new SortedSet<string>(StringComparer.Ordinal);
        var inRequired = false;
        foreach (var line in ReadSchemaLines(schemaName))
        {
            if (Indent(line) == 6)
            {
                inRequired = line == "      required:";
                if (line.StartsWith("      required: [", StringComparison.Ordinal))
                {
                    required.UnionWith(line.TrimStart()["required: [".Length..].TrimEnd(']').Split(',').Select(name => name.Trim()));
                }
            }
            else if (inRequired && line.TrimStart().StartsWith("- ", StringComparison.Ordinal))
            {
                required.Add(line.TrimStart()[2..]);
            }
        }

        return required;
    }

    /// <summary>
    /// Returns the values listed under <c>components.schemas.{name}.properties.{property}.enum</c>, in order, without the
    /// quotes a value such as <c>"off"</c> needs so older YAML readers don't take it for a boolean; or, for a property that
    /// refers to an enum's schema, directly or through <c>allOf</c>, that schema's values.
    /// </summary>
    public static List<string> ReadSchemaPropertyEnum(string schemaName, string propertyName)
    {
        var values = new List<string>();
        string? referred = null;
        var inProperty = false;
        var inEnum = false;
        foreach (var line in ReadSchemaLines(schemaName))
        {
            var indent = Indent(line);
            if (indent <= 8)
            {
                inProperty = line == $"        {propertyName}:";
                inEnum = false;
            }
            else if (inProperty && SchemaReference.Match(line) is { Success: true } reference)
            {
                referred = reference.Groups[1].Value;
            }
            else if (indent == 10)
            {
                inEnum = inProperty && line == "          enum:";
            }
            else if (inEnum && line.TrimStart().StartsWith("- ", StringComparison.Ordinal))
            {
                values.Add(line.TrimStart()[2..].Trim('"'));
            }
        }

        if (referred is not null)
        {
            return ReadSchemaEnum(referred);
        }

        Assert.True(values.Count > 0, $"openapi.yaml lists no enum values for {schemaName}.{propertyName}.");
        return values;
    }

    /// <summary>Returns the values listed under <c>components.schemas.{name}.enum</c>, in order.</summary>
    public static List<string> ReadSchemaEnum(string schemaName)
    {
        var values = new List<string>();
        var inEnum = false;
        foreach (var line in ReadSchemaLines(schemaName))
        {
            if (Indent(line) == 6)
            {
                inEnum = line == "      enum:";
            }
            else if (inEnum && line.TrimStart().StartsWith("- ", StringComparison.Ordinal))
            {
                values.Add(line.TrimStart()[2..]);
            }
        }

        Assert.True(values.Count > 0, $"openapi.yaml lists no enum values for {schemaName}.");
        return values;
    }

    /// <summary>Returns the name of every schema under <c>components.schemas</c>.</summary>
    public static SortedSet<string> ReadSchemaNames()
    {
        var lines = ReadLines();
        var schemasIndex = SchemasIndex(lines);
        return new SortedSet<string>(
            lines.Skip(schemasIndex + 1)
                .Where(line => line.Length > 0)
                .TakeWhile(line => Indent(line) > 2)
                .Select(line => SchemaNameLine.Match(line))
                .Where(match => match.Success)
                .Select(match => match.Groups[1].Value),
            StringComparer.Ordinal);
    }

    /// <summary>
    /// Returns the schema names that <c>components.schemas.{name}.properties.{property}.oneOf</c> refers to, in order.
    /// </summary>
    public static List<string> ReadSchemaPropertyOneOf(string schemaName, string propertyName)
    {
        var referred = new List<string>();
        var inProperty = false;
        var inOneOf = false;
        foreach (var line in ReadSchemaLines(schemaName))
        {
            var indent = Indent(line);
            if (indent <= 8)
            {
                inProperty = line == $"        {propertyName}:";
                inOneOf = false;
            }
            else if (indent == 10)
            {
                inOneOf = inProperty && line == "          oneOf:";
            }
            else if (inOneOf && SchemaReference.Match(line) is { Success: true } reference)
            {
                referred.Add(reference.Groups[1].Value);
            }
        }

        Assert.True(referred.Count > 0, $"openapi.yaml lists no oneOf schemas for {schemaName}.{propertyName}.");
        return referred;
    }

    /// <summary>The non-blank lines of <c>components.schemas.{name}</c> below its name.</summary>
    private static IEnumerable<string> ReadSchemaLines(string schemaName)
    {
        var lines = ReadLines();
        var schemasIndex = SchemasIndex(lines);

        var start = Array.IndexOf(lines, $"    {schemaName}:", schemasIndex);
        Assert.True(start >= 0, $"openapi.yaml has no schema named {schemaName}.");

        return lines.Skip(start + 1).Where(line => line.Length > 0).TakeWhile(line => Indent(line) > 4);
    }

    private static int SchemasIndex(string[] lines)
    {
        var schemasIndex = Array.IndexOf(lines, "  schemas:");
        Assert.True(schemasIndex >= 0, "openapi.yaml has no components.schemas section.");
        return schemasIndex;
    }

    private static int Indent(string line) => line.Length - line.TrimStart().Length;

    public static JsonElement SerializeAsServer<T>(T value)
    {
        return JsonSerializer.SerializeToElement(value, ServerJsonOptions);
    }

    /// <summary>The reason a route's refusal gives the user: the <c>error</c> of its body as the server sends it.</summary>
    public static string? ErrorReason(IResult result)
    {
        return SerializeAsServer(Assert.IsAssignableFrom<IValueHttpResult>(result).Value).GetProperty("error").GetString();
    }

    public static void AssertMatchesSchema(JsonElement json, string schemaName)
    {
        Assert.Equal(JsonValueKind.Object, json.ValueKind);
        var returned = new SortedSet<string>(json.EnumerateObject().Select(property => property.Name), StringComparer.Ordinal);
        var specified = ReadSchemaProperties(schemaName);
        Assert.True(
            returned.SetEquals(specified),
            $"{schemaName}: server returns [{string.Join(", ", returned)}] but the spec lists [{string.Join(", ", specified)}].");
    }
}
