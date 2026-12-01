using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;

/// <summary>和自动化平台（本机 server.js，默认 8772 端口）说话：小狗只负责收集圈选的行和弹确认卡片，流程在平台上跑。</summary>
public static class PlatformClient
{
	public static string BaseUrl = "http://127.0.0.1:8772";

	[DataContract]
	public sealed class RowDto
	{
		[DataMember(Name = "row")] public int Row;
		[DataMember(Name = "org")] public string Org;
		[DataMember(Name = "insured")] public string Insured;
		[DataMember(Name = "date")] public string Date;
		[DataMember(Name = "agent")] public string Agent;
		[DataMember(Name = "remark")] public string Remark;
	}

	[DataContract]
	public sealed class StartRequest
	{
		[DataMember(Name = "rows")] public List<RowDto> Rows;
	}

	[DataContract]
	public sealed class Message
	{
		[DataMember(Name = "to")] public string To;
		[DataMember(Name = "text")] public string Text;
	}

	[DataContract]
	public sealed class StartResponse
	{
		[DataMember(Name = "ok")] public bool Ok;
		[DataMember(Name = "error")] public string Error;
		[DataMember(Name = "runId")] public string RunId;
		[DataMember(Name = "messages")] public List<Message> Messages;
		[DataMember(Name = "problems")] public List<string> Problems;
	}

	[DataContract]
	public sealed class ConfirmRequest
	{
		[DataMember(Name = "runId")] public string RunId;
	}

	[DataContract]
	public sealed class ConfirmResponse
	{
		[DataMember(Name = "ok")] public bool Ok;
		[DataMember(Name = "error")] public string Error;
		[DataMember(Name = "summary")] public string Summary;
		[DataMember(Name = "failed")] public List<string> Failed;
	}

	private static TOut Post<TIn, TOut>(string path, TIn body)
	{
		byte[] payload;
		using (MemoryStream ms = new MemoryStream())
		{
			new DataContractJsonSerializer(typeof(TIn)).WriteObject(ms, body);
			payload = ms.ToArray();
		}
		HttpWebRequest req = (HttpWebRequest)WebRequest.Create(BaseUrl + path);
		req.Method = "POST";
		req.ContentType = "application/json; charset=utf-8";
		req.Timeout = 120000;
		req.Proxy = null;   // 本机地址，不走系统代理
		using (Stream s = req.GetRequestStream())
		{
			s.Write(payload, 0, payload.Length);
		}
		HttpWebResponse resp;
		try
		{
			resp = (HttpWebResponse)req.GetResponse();
		}
		catch (WebException ex)
		{
			resp = ex.Response as HttpWebResponse;
			if (resp == null)
			{
				throw new InvalidOperationException("连不上自动化平台（" + BaseUrl + "），先把平台打开再双击小狗。");
			}
		}
		using (resp)
		using (Stream rs = resp.GetResponseStream())
		{
			return (TOut)new DataContractJsonSerializer(typeof(TOut)).ReadObject(rs);
		}
	}

	public static StartResponse Start(List<LedgerRow> rows)
	{
		StartRequest req = new StartRequest { Rows = new List<RowDto>() };
		foreach (LedgerRow r in rows)
		{
			req.Rows.Add(new RowDto { Row = r.Row, Org = r.Org, Insured = r.Insured, Date = r.Date, Agent = r.Agent, Remark = r.Remark });
		}
		return Post<StartRequest, StartResponse>("/api/bujian/start", req);
	}

	public static ConfirmResponse Confirm(string runId)
	{
		return Post<ConfirmRequest, ConfirmResponse>("/api/bujian/confirm", new ConfirmRequest { RunId = runId });
	}
}
